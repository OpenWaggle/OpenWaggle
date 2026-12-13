import { createHash } from 'node:crypto'
import { safeDecodeUnknown, Schema } from '@shared/schema'
import type { WorkspaceFilesChangedEvent } from '@shared/types/workspace-files'
import { isFolderMissingAnswer } from '@shared/utils/folder-missing'
import { mergeWorkspaceFilesChanged } from '@shared/utils/workspace-files-changed'
import { createLogger } from '../logger'
import type { RendererSurface } from '../ports/desktop-shell/renderer-surfaces'
import {
  onGuiMachineReconnected,
  onGuiMachineStream,
  requestGuiMachine,
} from '../session-host/gui-machine-client'

/**
 * The window's half of the Files panel watcher (ADR 0079, plan §4.2). The Session Host watches;
 * this keeps which windows watch which folder, holds one Host stream per folder on the machine
 * connection, and sends each change to the folder's windows on `workspace-files:changed`, as the
 * window's own watcher did. After the machine connection comes back it watches every folder
 * again and tells its windows to read the listing again. A folder that is gone by then is asked
 * for again until it is back.
 */

const logger = createLogger('workspace-file-watch-relay')
const LANE_HASH_LENGTH = 16
/** Stream ids whose first change came before the answer that named them, kept latest only. */
const MAX_EARLY_STREAMS = 16
/** Waits between the attempts to watch a folder again after a reconnect the Host refused. */
const RESUBSCRIBE_RETRY_DELAYS_MS = [250, 1_000, 4_000]
/** The wait between asking for a folder that was gone at a reconnect, after those same waits. */
const GONE_FOLDER_ASK_AGAIN_MS = 5_000

const watchAnswerSchema = Schema.Struct({ workingPath: Schema.String, streamId: Schema.String })

interface WindowWatch {
  readonly surface: RendererSurface
  readonly onDestroyed: () => void
}

/** One folder as the renderer named it, with the windows that watch it. */
interface WatchedFolder {
  readonly requestedPath: string
  readonly laneKey: string
  workingPath: string | null
  streamId: string | null
  readonly windows: Map<number, WindowWatch>
  /** Watch, unwatch and resubscribe of this folder run one after another. */
  queue: Promise<void>
  queued: number
}

const folders = new Map<string, WatchedFolder>()
const foldersByStream = new Map<string, WatchedFolder>()
const earlyEvents = new Map<string, WorkspaceFilesChangedEvent>()
/** Counts reconnects, so the retries of an older one stop when a newer one starts its own. */
let reconnects = 0

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function folderFor(requestedPath: string) {
  const existing = folders.get(requestedPath)
  if (existing) return existing
  const digest = createHash('sha256').update(requestedPath).digest('hex')
  const folder: WatchedFolder = {
    requestedPath,
    laneKey: `workspace-files:watch:${digest.slice(0, LANE_HASH_LENGTH)}`,
    workingPath: null,
    streamId: null,
    windows: new Map(),
    queue: Promise.resolve(),
    queued: 0,
  }
  folders.set(requestedPath, folder)
  return folder
}

/** Runs `step` after the folder's earlier steps, and forgets a folder nothing watches any more. */
function serialized<T>(folder: WatchedFolder, step: () => Promise<T>) {
  folder.queued += 1
  const run = folder.queue.then(step)
  folder.queue = run.then(
    () => undefined,
    () => undefined,
  )
  return run.finally(() => {
    folder.queued -= 1
    const unused = folder.queued === 0 && folder.windows.size === 0 && folder.streamId === null
    if (unused && folders.get(folder.requestedPath) === folder) folders.delete(folder.requestedPath)
  })
}

/** Forgets the folder's closed windows; answers whether that left it with none. */
function pruneClosedWindows(folder: WatchedFolder) {
  const before = folder.windows.size
  for (const [id, { surface }] of folder.windows) {
    if (surface.isDestroyed()) folder.windows.delete(id)
  }
  return before > 0 && folder.windows.size === 0
}

/** Stops the Host's stream of a folder whose last window went away without an unwatch. */
function releaseIfUnwatched(folder: WatchedFolder) {
  void serialized(folder, async () => {
    if (folder.windows.size === 0) await unsubscribe(folder)
  })
}

function sendToWindows(folder: WatchedFolder, event: WorkspaceFilesChangedEvent) {
  if (pruneClosedWindows(folder)) {
    releaseIfUnwatched(folder)
    return
  }
  for (const { surface } of folder.windows.values()) surface.send('workspace-files:changed', event)
}

function relayChange(streamId: string, event: WorkspaceFilesChangedEvent) {
  const folder = foldersByStream.get(streamId)
  if (folder) {
    sendToWindows(folder, event)
    return
  }
  // The stream's first change can come before the answer that names the stream.
  const earlier = earlyEvents.get(streamId)
  earlyEvents.delete(streamId)
  earlyEvents.set(streamId, earlier ? mergeWorkspaceFilesChanged(earlier, event) : event)
  const oldest = earlyEvents.keys().next()
  if (earlyEvents.size > MAX_EARLY_STREAMS && !oldest.done) earlyEvents.delete(oldest.value)
}

/** Opens the folder's Host stream; answers the Host's answer for a folder that is gone instead. */
async function subscribe(folder: WatchedFolder) {
  const answer = await requestGuiMachine('workspace-files:watch', folder.laneKey, [
    folder.requestedPath,
  ])
  if (isFolderMissingAnswer(answer)) return answer
  const decoded = safeDecodeUnknown(watchAnswerSchema, answer)
  if (!decoded.success) {
    throw new Error(`The Session Host answered a folder watch oddly: ${decoded.issues.join('; ')}`)
  }
  folder.streamId = decoded.data.streamId
  folder.workingPath = decoded.data.workingPath
  foldersByStream.set(decoded.data.streamId, folder)
  return null
}

function unsubscribe(folder: WatchedFolder) {
  const streamId = folder.streamId
  if (streamId === null) return Promise.resolve()
  folder.streamId = null
  foldersByStream.delete(streamId)
  earlyEvents.delete(streamId)
  return requestGuiMachine('workspace-files:unwatch', folder.laneKey, [streamId]).then(
    () => undefined,
    (error: unknown) => {
      logger.warn('A folder watch did not stop in the Session Host', { error: message(error) })
    },
  )
}

function addWindow(folder: WatchedFolder, surface: RendererSurface) {
  if (folder.windows.has(surface.id)) return
  // One listener per window and folder, taken off again on unwatch (#592).
  const onDestroyed = () => {
    void unwatchWorkspaceFolder(surface.id, folder.requestedPath)
  }
  surface.once('destroyed', onDestroyed)
  folder.windows.set(surface.id, { surface, onDestroyed })
}

function removeWindow(folder: WatchedFolder, surfaceId: number) {
  const watch = folder.windows.get(surfaceId)
  if (!watch) return
  watch.surface.removeListener('destroyed', watch.onDestroyed)
  folder.windows.delete(surfaceId)
}

/** Watches a folder for a window; answers the folder's canonical path, which events name. */
export function watchWorkspaceFolder(surface: RendererSurface, requestedPath: string) {
  const folder = folderFor(requestedPath)
  return serialized(folder, async () => {
    if (folder.streamId === null) {
      // Nothing to watch, and no window joins the folder: the next watch asks the Host again.
      const missing = await subscribe(folder)
      if (missing) return missing
    }
    // The window closed while the Host started the watch: its `destroyed` already fired.
    if (surface.isDestroyed()) {
      pruneClosedWindows(folder)
      if (folder.windows.size === 0) await unsubscribe(folder)
      return folder.workingPath ?? requestedPath
    }
    addWindow(folder, surface)
    const early = folder.streamId === null ? undefined : earlyEvents.get(folder.streamId)
    if (early && folder.streamId !== null) {
      earlyEvents.delete(folder.streamId)
      sendToWindows(folder, early)
    }
    return folder.workingPath ?? requestedPath
  })
}

/** Stops a window's watch of a folder; the Host stops watching after the folder's last window. */
export function unwatchWorkspaceFolder(surfaceId: number, requestedPath: string) {
  const folder = folders.get(requestedPath)
  if (!folder) return Promise.resolve()
  return serialized(folder, async () => {
    removeWindow(folder, surfaceId)
    if (folder.windows.size === 0) await unsubscribe(folder)
  })
}

function delay(milliseconds: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, milliseconds))
}

/** What a watching window reads as "read the listing again". */
function readAgain(folder: WatchedFolder) {
  const event: WorkspaceFilesChangedEvent = {
    workingPath: folder.workingPath ?? folder.requestedPath,
    paths: [],
    overflow: true,
  }
  return event
}

/** Whether a folder's resumed watch is no longer wanted: a newer reconnect or watch took over. */
function isResumeOver(folder: WatchedFolder, reconnect: number) {
  pruneClosedWindows(folder)
  return reconnect !== reconnects || folder.windows.size === 0 || folder.streamId !== null
}

/**
 * Watches a folder again, retrying a refusal a few times. Answers `watched` when the folder has a
 * stream or no longer needs one, `gone` when the Host says the folder is not there, and `refused`
 * when the retries ran out. Stops early when a newer reconnect takes over.
 */
async function resubscribe(folder: WatchedFolder, reconnect: number) {
  for (let attempt = 0; ; attempt += 1) {
    if (isResumeOver(folder, reconnect)) return 'watched'
    try {
      return (await subscribe(folder)) === null ? 'watched' : 'gone'
    } catch (error) {
      const wait = RESUBSCRIBE_RETRY_DELAYS_MS[attempt]
      if (wait === undefined) {
        logger.warn('A folder watch did not resume after the Session Host came back', {
          error: message(error),
        })
        return 'refused'
      }
      await delay(wait)
    }
  }
}

/**
 * Asks the Host again for a folder that was gone when its watch was to resume: until it is back,
 * its last window stops watching, or a newer reconnect or watch takes over. The folder keeps its
 * windows meanwhile, and they are told to read again once it is back, so a worktree made again at
 * the same path is watched without its view having to ask. Each wait is outside the folder's
 * queue, so a watch or an unwatch of the folder does not wait for it. A request that fails is
 * asked again in the same way, and only the first failure is logged.
 */
function watchAgainWhenBack(folder: WatchedFolder, reconnect: number, attempt = 0, logged = false) {
  const wait = RESUBSCRIBE_RETRY_DELAYS_MS[attempt] ?? GONE_FOLDER_ASK_AGAIN_MS
  const timer = setTimeout(() => {
    void serialized(folder, async () => {
      if (isResumeOver(folder, reconnect)) return
      if (await subscribe(folder)) {
        watchAgainWhenBack(folder, reconnect, attempt + 1, logged)
        return
      }
      sendToWindows(folder, readAgain(folder))
    }).catch((error: unknown) => {
      const said = { error: message(error) }
      if (!logged) logger.warn('A folder watch did not resume; it is asked for again', said)
      watchAgainWhenBack(folder, reconnect, attempt + 1, true)
    })
  }, wait)
  timer.unref()
}

/**
 * The Host dropped every stream of the old machine connection: watch each folder again and send
 * its windows `overflow`, which the renderer reads as "read the listing again". A folder the
 * Host still refuses after the retries is forgotten, windows and all, so the next view that
 * opens it watches it afresh instead of waiting on a watch that will never come. A folder that is
 * gone is not refused: it keeps its windows and is asked for again.
 */
function resubscribeAll() {
  reconnects += 1
  const reconnect = reconnects
  for (const folder of folders.values()) {
    if (folder.streamId !== null) {
      foldersByStream.delete(folder.streamId)
      folder.streamId = null
    }
    void serialized(folder, async () => {
      if (folder.windows.size === 0 || folder.streamId !== null) return
      const outcome = await resubscribe(folder, reconnect)
      if (reconnect !== reconnects) return
      sendToWindows(folder, readAgain(folder))
      if (outcome === 'gone') watchAgainWhenBack(folder, reconnect)
      if (outcome !== 'refused') return
      for (const surfaceId of [...folder.windows.keys()]) removeWindow(folder, surfaceId)
    }).catch((error: unknown) => {
      logger.warn('A folder watch did not resume', { error: message(error) })
    })
  }
}

let relayInstalled = false

/** Receives the Host's folder changes and resumes watches after a reconnect; once per process. */
export function installWorkspaceFileWatchRelay() {
  if (relayInstalled) return
  relayInstalled = true
  onGuiMachineStream('workspace-files-changed', relayChange)
  onGuiMachineReconnected(resubscribeAll)
}
