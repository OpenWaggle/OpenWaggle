import {
  type FileEntry,
  getAgentDir,
  parseSessionEntries,
  type SessionEntry,
  SessionManager,
  SettingsManager,
} from '@earendil-works/pi-coding-agent'
import type { SessionDetail } from '@shared/types/session'
import { Effect, FileSystem, Layer, Path } from 'effect'
import { runPlatformEffect } from '../../platform/platform-services'
import { measureSyncSpan } from '../../utils/sync-stall-attribution'
import {
  type PiSessionContinuation,
  type PiSessionFileRead,
  PiSessionFiles,
  type PiSessionFilesShape,
} from '../../ports/pi-session-discovery'
import {
  piSessionFileContentHasTail,
  piSessionFileStillHasTail,
  piSessionFileTailOf,
  readPiSessionFileAfterTail,
} from '../../store/pi-session-file-tail'
import { readPiProjectionBase } from '../../store/session-details/pi-projection-base'
import { piEntryNodeIdsWithPrefix } from './agent-kernel/pi-entry-node-ids'
import { runDirectoryOf, unsearchablePiSessionFolder } from './agent-kernel/pi-session-search'
import { findExistingPiSessionFile } from './agent-kernel/session-manager'
import { projectPiSessionSnapshot } from './agent-kernel/session-projection'
import { onlyUsageAppendedAfter } from './agent-kernel/usage-only-appends'
import { createPiSessionDiscoveryScanner } from './pi-session-discovery'
import { createPiSessionPromptOrigins } from './pi-session-prompt-origin'
import { isPiVirtualModel } from './pi-virtual-models'
import { fileModifiedMs, fileSizeBytes, isNotFound } from '../../platform/platform-file-errors'

function toError(cause: unknown) {
  return cause instanceof Error ? cause : new Error(String(cause))
}

/**
 * Whether a Pi file is there, deleted, or out of reach, and why. Deleted: nothing is at its path,
 * in a folder that is there. Out of reach: its folder is missing, as on a drive that is not
 * connected or one that was moved (`folder`); or it is a link whose target is missing, or it may
 * not be read (`file`). A file out of reach is never taken as a deletion, which would remove a
 * discovered Session.
 */
function fileAvailability(file: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const readable = yield* fs.stat(file).pipe(
        Effect.andThen(fs.access(file, { readable: true })),
        Effect.as('present' as const),
        Effect.catch((error) =>
          Effect.succeed(isNotFound(error) ? ('missing' as const) : ('file' as const)),
        ),
      )
      if (readable !== 'missing') return readable
      // `stat` follows a link; `lstat` finds a link whose target is gone.
      const entry = yield* fs.lstat(file).pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      )
      if (entry) return 'file' as const
      return yield* fs.stat(path.dirname(file)).pipe(
        Effect.map((folder) =>
          folder.type === 'Directory' ? ('deleted' as const) : ('folder' as const),
        ),
        Effect.orElseSucceed(() => 'folder' as const),
      )
    }),
  )
}

function fingerprintOf(file: string) {
  return runPlatformEffect(
    FileSystem.FileSystem.use((fs) => fs.stat(file)).pipe(
      Effect.map((info) => ({ size: fileSizeBytes(info), mtimeMs: fileModifiedMs(info) })),
      // Pi writes a session file only once it has something to keep.
      Effect.orElseSucceed(() => null),
    ),
  )
}

/** The whole file, as the Pi session file tail helpers read it. */
function readSessionFileBytes(file: string) {
  return runPlatformEffect(FileSystem.FileSystem.use((fs) => fs.readFile(file))).then((bytes) =>
    Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
  )
}

/**
 * The file holds the projected entries and, after them, at most usage entries: the cost records a
 * warming session appends for each prompt cache refresh. They change no transcript node a Session
 * shows, so projecting them would only move the Session in the sidebar. The projected entries are
 * matched by id, not only counted: `pi --resume` upgrading an older file rewrites the same number
 * of entries under new ids.
 */
function holdsOnlyProjectedEntries(
  entries: readonly SessionEntry[],
  input: Parameters<PiSessionFilesShape['readSnapshot']>[0],
) {
  const count = input.projectedPiEntryCount
  if (count === undefined || !input.projectedNodeIds) return false
  if (!onlyUsageAppendedAfter(entries, count)) return false
  const nodeIds = piEntryNodeIdsWithPrefix(input.piEntryNodeIdPrefix)
  const projected = input.projectedNodeIds
  return entries.slice(0, count).every((entry) => projected.has(nodeIds.toNodeId(entry.id)))
}

function modelReference(entry: { readonly provider: string; readonly modelId: string }) {
  return `${entry.provider}/${entry.modelId}`
}

function lastModelChangeBefore(branch: readonly SessionEntry[], index: number) {
  for (let candidate = index - 1; candidate >= 0; candidate--) {
    const entry = branch[candidate]
    if (entry?.type === 'model_change') return modelReference(entry)
  }
  return undefined
}

/**
 * The model selection the branch records, as Pi's `getBranchSelection` reads it for
 * `pi --resume`: a model change holds until the next response, whose physical model then wins,
 * unless the change named a virtual model, which only the catalog can tell.
 */
function branchModelSelection(branch: readonly SessionEntry[]) {
  for (let index = branch.length - 1; index >= 0; index--) {
    const entry = branch[index]
    if (entry?.type === 'model_change') return { lastModel: modelReference(entry) }
    if (entry?.type !== 'message' || entry.message.role !== 'assistant') continue
    if (isPiVirtualModel(entry.message)) continue
    const response = modelReference({
      provider: entry.message.provider,
      modelId: entry.message.model,
    })
    const change = lastModelChangeBefore(branch, index)
    return { lastModel: response, ...(change ? { lastModelChange: change } : {}) }
  }
  return {}
}

/** Pi's default thinking level where the session ran: project settings over global ones. */
function folderDefaultThinkingLevel(fileEntries: readonly FileEntry[], fallbackCwd: string) {
  const header = fileEntries.find((entry) => entry.type === 'session')
  const cwd = header?.type === 'session' && header.cwd ? header.cwd : fallbackCwd
  try {
    const level = SettingsManager.create(cwd, getAgentDir()).getDefaultThinkingLevel()
    return level ? { defaultThinkingLevel: level } : {}
  } catch {
    // Pi starts with its defaults when a settings file cannot be read.
    return {}
  }
}

/** The branch's last thinking level change, which `pi --resume` continues with. */
function branchThinkingLevel(branch: readonly SessionEntry[]) {
  const change = branch.findLast((entry) => entry.type === 'thinking_level_change')
  return change?.type === 'thinking_level_change' ? { lastThinkingLevel: change.thinkingLevel } : {}
}

type ReadSnapshotInput = Parameters<PiSessionFilesShape['readSnapshot']>[0]

/**
 * The most appended bytes taken as possibly only usage entries (a usage line is about 0.5 KB, and a
 * warming session appends one or two per Run). More than that is read as a changed file, without
 * reading or parsing the appended region first.
 */
const MAX_USAGE_ONLY_APPEND_BYTES = 64 * 1024
/** How Pi's compact JSON lines name a usage entry; a line without it cannot be one. */
const USAGE_ENTRY_MARKER = '"type":"usage"'

function isUsageLine(line: string) {
  if (!line.includes(USAGE_ENTRY_MARKER)) return false
  try {
    const entry: unknown = JSON.parse(line)
    return typeof entry === 'object' && entry !== null && 'type' in entry && entry.type === 'usage'
  } catch {
    return false
  }
}

/**
 * Whether everything Pi appended since the projection's recorded tail is usage entries, read from
 * the appended bytes alone (D6): the file still has the tail's bytes where they were, and holds
 * only complete usage lines after it. Anything else, a partial last line or an append larger than
 * a few usage lines included, reads the file.
 */
async function onlyUsageAppendedAfterTail(input: ReadSnapshotInput, size: number) {
  const tail = input.projectedTail
  if (!tail || size <= tail.offset) return false
  if (size - tail.offset > MAX_USAGE_ONLY_APPEND_BYTES) return false
  if (!(await piSessionFileStillHasTail(input.piSessionFile, tail))) return false
  const appended = await readPiSessionFileAfterTail(input.piSessionFile, tail, size)
  if (!appended || appended.length !== size - tail.offset) return false
  const text = new TextDecoder().decode(appended)
  if (!text.endsWith('\n')) return false
  return text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .every(isUsageLine)
}

/** The Session's projection a changed file's snapshot can keep entries of, if it still applies. */
async function projectionBaseFor(input: ReadSnapshotInput, content: Buffer) {
  if (!input.sessionId || !input.projectedTail) return null
  const base = await readPiProjectionBase(input.sessionId)
  return base && piSessionFileContentHasTail(content, base.tail) ? base : null
}

/**
 * Reads a Pi session file for viewing, without changing it. `SessionManager.open` upgrades a file
 * in an older Pi format by rewriting it; the file is parsed and loaded into an in-memory manager
 * instead, so only a Run, which continues the session as `pi --resume` would, writes to it.
 * The fingerprint is taken first: a write that lands while the file is read leaves it stale, so
 * the next check reads again. Reading is asynchronous; only the parse runs on the event loop.
 */
async function readSnapshot(input: ReadSnapshotInput) {
  const file = input.piSessionFile
  const fingerprint = await fingerprintOf(file)
  if (!fingerprint) throw new Error(`Pi session file is missing: ${file}`)
  if (await onlyUsageAppendedAfterTail(input, fingerprint.size)) {
    const read: PiSessionFileRead = { kind: 'unchanged', fingerprint }
    return read
  }
  const content = await readSessionFileBytes(file)
  const fileEntries = measureSyncSpan(
    'pi:parse-file',
    () => parseSessionEntries(new TextDecoder().decode(content)),
    { bytes: content.byteLength },
  )
  if (!fileEntries.some((entry) => entry.type === 'session')) {
    throw new Error(`Pi session file has no session header: ${file}`)
  }
  const sessionManager = SessionManager.inMemory(input.cwd, undefined, fileEntries)
  const entries = sessionManager.getEntries()
  if (holdsOnlyProjectedEntries(entries, input)) {
    const read: PiSessionFileRead = { kind: 'unchanged', fingerprint }
    return read
  }
  const branch = sessionManager.getBranch()
  const name = sessionManager.getSessionName()?.trim()
  const read: PiSessionFileRead = {
    kind: 'changed',
    piSessionId: sessionManager.getSessionId(),
    piSessionFile: file,
    entryCount: entries.length,
    fingerprint: { ...fingerprint, tail: piSessionFileTailOf(content) },
    sessionSnapshot: projectPiSessionSnapshot(
      { sessionManager },
      piEntryNodeIdsWithPrefix(input.piEntryNodeIdPrefix),
      await projectionBaseFor(input, content),
    ),
    ...branchModelSelection(branch),
    ...branchThinkingLevel(branch),
    ...folderDefaultThinkingLevel(fileEntries, input.cwd),
    ...(name ? { name } : {}),
  }
  return read
}

/**
 * Searched over the Session's run directory when there is one, and over its checkout, worktree
 * and recorded folders in any case. A copy found is continued; a folder that cannot be read may
 * hold a newer one, so without one found what a Run would continue is unknown.
 */
async function continuationOf(session: SessionDetail) {
  const runDirectory = await runDirectoryOf(session)
  const file = await findExistingPiSessionFile(session, runDirectory)
  if (file) {
    const continuation: PiSessionContinuation = { kind: 'file', file }
    return continuation
  }
  const folder = await unsearchablePiSessionFolder(session, runDirectory)
  const continuation: PiSessionContinuation = folder
    ? { kind: 'unsearchable', folder }
    : { kind: 'new' }
  return continuation
}

export function createPiSessionFiles(options: { readonly sessionsRoot?: string } = {}) {
  const scanner = createPiSessionDiscoveryScanner(options)
  const promptOrigins = createPiSessionPromptOrigins()
  return {
    discover: (input) => Effect.tryPromise({ try: () => scanner.scan(input), catch: toError }),
    titleSource: (file) => Effect.promise(() => scanner.titleSource(file)),
    lastPromptOrigin: (file) => Effect.promise(() => promptOrigins.lastPromptOrigin(file)),
    fingerprint: (file) => Effect.promise(() => fingerprintOf(file)),
    isDeleted: (file) =>
      Effect.promise(() => fileAvailability(file)).pipe(
        Effect.map((availability) => availability === 'deleted'),
      ),
    unavailability: (file) =>
      Effect.promise(() => fileAvailability(file)).pipe(
        Effect.map((availability) =>
          availability === 'folder' || availability === 'file' ? availability : undefined,
        ),
      ),
    continuedFile: (session) => Effect.promise(() => continuationOf(session)),
    readSnapshot: (input) => Effect.tryPromise({ try: () => readSnapshot(input), catch: toError }),
  } satisfies PiSessionFilesShape
}

export const PiSessionFilesLive = Layer.sync(PiSessionFiles, () => createPiSessionFiles())
