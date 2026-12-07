import { decodeUnknownOrThrow, safeDecodeUnknown, type Schema } from '@shared/schema'
import {
  workspaceAbsoluteFileExternalOpenInputSchema,
  workspaceDocumentApplyInputSchema,
  workspaceFileExternalOpenInputSchema,
  workspaceFileWriteInputSchema,
  workspaceNonEmptyStringSchema,
} from '@shared/schemas/workspace-files-requests'
import type { IpcInvokeChannel } from '@shared/types/ipc'
import * as Effect from 'effect/Effect'
import { invokeConfiguredHostUiRaw } from '../application/gui-session-command-router'
import { authorizeWorkspaceProject } from '../application/workspace-project-authorization'
import type { IpcInvocation } from '../ports/desktop-shell/ipc-transport'
import { WorkspaceFileService } from '../ports/workspace-file-service'
import { validateProjectPath } from '../utils/project-path-validation'
import { assertBoundedDocumentEditWorkload } from '../utils/workspace-document-edit-workload'
import { fromWorkspaceFileReadWire } from '../utils/workspace-file-read-wire'
import { invalidateGitStatusCache } from './git/status-cache'
import {
  GuiSessionHostNotAttachedError,
  hostHandle,
  RelayedHostResult,
  relayingHandle,
  typedHandle,
} from './typed-ipc'
import {
  installWorkspaceFileWatchRelay,
  unwatchWorkspaceFolder,
  watchWorkspaceFolder,
} from './workspace-file-watch-relay'

/**
 * Workspace files (ADR 0079). The Session Host reads, searches, saves, changes and watches the
 * files; this window relays those channels to it. Opening a file in an external editor, listing
 * those editors and revealing an entry still run here until stage 2 decides where they belong.
 */

function validatedProjectPath(rawProjectPath: string) {
  return authorizeWorkspaceProject(
    decodeUnknownOrThrow(workspaceNonEmptyStringSchema, rawProjectPath),
  )
}

/** Each window's content search is its own: a newer search or a cancel ends only that window's. */
function searchOwner(event: IpcInvocation) {
  return `window:${String(event.sender.id)}`
}

/**
 * Refuses an oversized or malformed save here, with the message the window gave before, so a
 * save is never sent whole to the Host's shared inbound budget only to be refused there.
 */
function checkedSave<A>(
  channel: IpcInvokeChannel,
  schema: Schema.Codec<A, unknown>,
  input: unknown,
) {
  const decoded = safeDecodeUnknown(schema, input)
  if (!decoded.success) {
    throw new Error(`Invalid arguments for "${channel}": ${decoded.issues.join('; ')}`)
  }
  return decoded.data
}

/**
 * Until the git channels run in the Host too, the window keeps its own Git status cache, and its
 * invalidation also tells every window that the working tree changed. The Host invalidates its
 * own copy in the same step as the change.
 */
function invalidateWindowGitStatus(rawProjectPath: string) {
  return Effect.gen(function* () {
    const projectPath = yield* validateProjectPath(rawProjectPath)
    if (projectPath) invalidateGitStatusCache(projectPath)
  })
}

function invalidateAfterSave(result: unknown, input: { readonly projectPath: string }) {
  const savedFile =
    typeof result === 'object' && result !== null && 'status' in result && result.status === 'saved'
  return savedFile ? invalidateWindowGitStatus(input.projectPath) : Effect.void
}

/** A read relayed to the Host, with an image or PDF preview's bytes as the renderer takes them. */
function readThroughHost(
  channel: 'workspace-files:read' | 'workspace-files:read-with-encoding',
  args: readonly unknown[],
) {
  return Effect.tryPromise({
    try: async () => {
      const remote = await invokeConfiguredHostUiRaw(channel, args)
      if (!remote.handled) throw new GuiSessionHostNotAttachedError(channel)
      return new RelayedHostResult(fromWorkspaceFileReadWire(remote.result))
    },
    catch: (error) => error,
  })
}

function registerHostWorkspaceFileHandlers() {
  hostHandle('workspace-files:search')
  hostHandle('workspace-files:search-content', {
    prepareRemoteArgs: (event, ...args) => [...args, searchOwner(event)],
  })
  hostHandle('workspace-files:cancel-content-search', {
    prepareRemoteArgs: (event, ...args) => [...args, searchOwner(event)],
  })
  relayingHandle('workspace-files:read', (_event, ...args) =>
    readThroughHost('workspace-files:read', args),
  )
  relayingHandle('workspace-files:read-with-encoding', (_event, ...args) =>
    readThroughHost('workspace-files:read-with-encoding', args),
  )
  hostHandle('workspace-files:read-page')
  hostHandle('workspace-files:write', {
    prepareRemoteArgs: (_event, input) => {
      checkedSave('workspace-files:write', workspaceFileWriteInputSchema, input)
      return [input]
    },
    afterRemote: invalidateAfterSave,
  })
  hostHandle('workspace-files:apply-document-edits', {
    prepareRemoteArgs: (_event, input) => {
      assertBoundedDocumentEditWorkload(
        checkedSave(
          'workspace-files:apply-document-edits',
          workspaceDocumentApplyInputSchema,
          input,
        ),
      )
      return [input]
    },
    afterRemote: invalidateAfterSave,
  })
  for (const channel of [
    'workspace-files:create-entry',
    'workspace-files:move-entry',
    'workspace-files:duplicate-entry',
    'workspace-files:trash-entry',
  ] as const) {
    hostHandle(channel, {
      afterRemote: (_result, input) => invalidateWindowGitStatus(input.projectPath),
    })
  }
}

function registerWorkspaceFileWatchHandlers() {
  installWorkspaceFileWatchRelay()
  relayingHandle('workspace-files:watch', (event, rawProjectPath) =>
    Effect.tryPromise({
      try: () => watchWorkspaceFolder(event.sender, rawProjectPath),
      catch: (error) => error,
    }),
  )
  relayingHandle('workspace-files:unwatch', (event, rawProjectPath) =>
    Effect.promise(() => unwatchWorkspaceFolder(event.sender.id, rawProjectPath)),
  )
}

/** The channels whose place stage 2 decides (handler audit: UNSURE); unchanged in the window. */
function registerWindowWorkspaceFileHandlers() {
  typedHandle('workspace-files:list-external-editors', () =>
    Effect.gen(function* () {
      const workspaceFiles = yield* WorkspaceFileService
      const editors = yield* workspaceFiles.listExternalEditors()
      return [...editors]
    }),
  )

  typedHandle('workspace-files:open-external', (_event, rawInput) =>
    Effect.gen(function* () {
      const input = decodeUnknownOrThrow(workspaceFileExternalOpenInputSchema, rawInput)
      const projectPath = yield* validatedProjectPath(input.projectPath)
      const workspaceFiles = yield* WorkspaceFileService
      yield* workspaceFiles.openFile({ ...input, projectPath })
    }),
  )

  typedHandle('workspace-files:open-absolute-external', (_event, rawInput) =>
    Effect.gen(function* () {
      const input = decodeUnknownOrThrow(workspaceAbsoluteFileExternalOpenInputSchema, rawInput)
      const workspaceFiles = yield* WorkspaceFileService
      yield* workspaceFiles.openAbsoluteFile(input)
    }),
  )

  typedHandle('workspace-files:reveal-entry', (_event, rawProjectPath, rawPath) =>
    Effect.gen(function* () {
      const projectPath = yield* validatedProjectPath(rawProjectPath)
      const relativePath = decodeUnknownOrThrow(workspaceNonEmptyStringSchema, rawPath)
      const workspaceFiles = yield* WorkspaceFileService
      yield* workspaceFiles.revealEntry({ projectPath, path: relativePath })
    }),
  )
}

export function registerWorkspaceFileHandlers() {
  registerHostWorkspaceFileHandlers()
  registerWorkspaceFileWatchHandlers()
  registerWindowWorkspaceFileHandlers()
}
