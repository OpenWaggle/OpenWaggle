import { safeDecodeUnknown } from '@shared/schema'
import { workspaceNonEmptyStringSchema } from '@shared/schemas/workspace-files-requests'
import type { WorkspaceFilesChangedEvent } from '@shared/types/workspace-files'
import { isFolderMissingAnswer } from '@shared/utils/folder-missing'
import { mergeWorkspaceFilesChanged } from '@shared/utils/workspace-files-changed'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import { createLogger } from '../logger'
import {
  WorkspaceFileService,
  type WorkspaceFileServiceShape,
  type WorkspaceFileWatchSubscriber,
} from '../ports/workspace-file-service'
import { answerFolderMissing } from './folder-missing-answer'
import type { HostMachineDispatchContext, HostMachineStream } from './host-machine-connection'
import { authorizeHostUiWorkspaceProject } from './workspace-project-authorization'

/**
 * The Files panel's watcher as a machine stream (revision 35, ADR 0079, plan §4.2). A desktop
 * connection's watch of a folder opens one `workspace-files-changed` stream, which joins the
 * folder's watcher as a subscriber; an unwatch, or the connection closing, closes the stream and
 * leaves the watcher, which stops after its last subscriber.
 */

const logger = createLogger('workspace-file-watch')

interface ConnectionWatch {
  readonly projectRoot: string
  readonly stream: HostMachineStream
}

/** Each desktop connection's watches, by the stream id the window holds. */
const watchesByConnection = new Map<string, Map<string, ConnectionWatch>>()

/**
 * A watcher subscriber that sends on `stream`, latest wins: while one frame waits for the
 * connection's credit, later batches merge into the next one, so a window that reads slowly holds
 * at most one waiting frame per watched folder, never a queue.
 */
function streamSubscriber(stream: HostMachineStream) {
  const state: { pending: WorkspaceFilesChangedEvent | null; sending: boolean; closed: boolean } = {
    pending: null,
    sending: false,
    closed: false,
  }

  async function sendPending() {
    state.sending = true
    try {
      while (state.pending && !state.closed) {
        const event = state.pending
        state.pending = null
        if (!(await stream.send({ kind: 'workspace-files-changed', event }))) state.closed = true
      }
    } catch (error) {
      state.closed = true
      logger.warn('A workspace file change could not be sent', {
        error: error instanceof Error ? error.message : String(error),
      })
    } finally {
      state.sending = false
    }
  }

  const subscriber: WorkspaceFileWatchSubscriber = {
    id: stream.streamId,
    isClosed: () => state.closed,
    deliver: (event) => {
      if (state.closed) return
      state.pending = state.pending ? mergeWorkspaceFilesChanged(state.pending, event) : event
      if (!state.sending) void sendPending()
    },
  }
  return { subscriber, close: () => (state.closed = true) }
}

function leaveWatcher(
  workspaceFiles: WorkspaceFileServiceShape,
  projectRoot: string,
  subscriberId: string,
) {
  Effect.runPromise(workspaceFiles.unwatch({ projectRoot, subscriberId })).catch(
    (error: unknown) => {
      logger.warn('A workspace file watch did not stop cleanly', {
        error: error instanceof Error ? error.message : String(error),
      })
    },
  )
}

/** Starts watching a folder for the calling desktop connection; answers its stream id. */
export function watchWorkspaceFilesOperation(
  rawProjectPath: unknown,
  context: HostMachineDispatchContext,
) {
  return Effect.gen(function* () {
    const decoded = safeDecodeUnknown(workspaceNonEmptyStringSchema, rawProjectPath)
    if (!decoded.success) {
      return yield* Effect.fail(
        new Error(`Invalid arguments for "workspace-files:watch": ${decoded.issues.join('; ')}`),
      )
    }
    const projectRoot = yield* answerFolderMissing(
      decoded.data,
      authorizeHostUiWorkspaceProject(decoded.data),
    )
    // A folder that is gone has nothing to watch; the Files panel says so from its own listing.
    if (isFolderMissingAnswer(projectRoot)) return projectRoot
    const workspaceFiles = yield* WorkspaceFileService
    const { connection } = context
    const opened: { streamId?: string; close?: () => void } = {}
    const stream = connection.openStream({
      onClose: () => {
        opened.close?.()
        const watches = watchesByConnection.get(connection.connectionId)
        if (opened.streamId === undefined) return
        watches?.delete(opened.streamId)
        if (watches?.size === 0) watchesByConnection.delete(connection.connectionId)
        leaveWatcher(workspaceFiles, projectRoot, opened.streamId)
      },
    })
    const { subscriber, close } = streamSubscriber(stream)
    opened.streamId = stream.streamId
    opened.close = close
    const watches =
      watchesByConnection.get(connection.connectionId) ?? new Map<string, ConnectionWatch>()
    watches.set(stream.streamId, { projectRoot, stream })
    watchesByConnection.set(connection.connectionId, watches)
    // The stream closes when the connection does, and its close leaves the watcher. A watch cut
    // short by the app going away therefore closes its stream, and one whose stream closed while
    // the watcher started leaves the watcher again, so neither keeps a folder watched.
    yield* workspaceFiles.watch({ projectRoot, subscriber }).pipe(
      Effect.onExit((exit) =>
        Effect.sync(() => {
          if (Exit.isFailure(exit)) {
            stream.close()
            return
          }
          if (subscriber.isClosed()) leaveWatcher(workspaceFiles, projectRoot, subscriber.id)
        }),
      ),
    )
    return { workingPath: projectRoot, streamId: stream.streamId }
  })
}

/** Stops one of the calling connection's watches; another connection's stream id does nothing. */
export function unwatchWorkspaceFilesOperation(
  rawStreamId: unknown,
  context: HostMachineDispatchContext,
) {
  return Effect.sync(() => {
    if (typeof rawStreamId !== 'string') return
    watchesByConnection.get(context.connection.connectionId)?.get(rawStreamId)?.stream.close()
  })
}
