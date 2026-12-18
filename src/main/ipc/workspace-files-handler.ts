import { decodeUnknownOrThrow, safeDecodeUnknown, type Schema } from '@shared/schema'
import {
  workspaceAbsoluteFileExternalOpenInputSchema,
  workspaceDocumentApplyInputSchema,
  workspaceFileExternalOpenInputSchema,
  workspaceFileWriteInputSchema,
  workspaceNonEmptyStringSchema,
} from '@shared/schemas/workspace-files-requests'
import type { IpcInvokeChannel } from '@shared/types/ipc'
import type {
  WorkspaceDocumentApplyInput,
  WorkspaceFileWriteInput,
} from '@shared/types/workspace-files'
import * as Effect from 'effect/Effect'
import { invokeConfiguredHostUiRaw } from '../application/gui-session-command-router'
import { authorizeWorkspaceProject } from '../application/workspace-project-authorization'
import type { IpcInvocation } from '../ports/desktop-shell/ipc-transport'
import { WorkspaceFileDesktopActions } from '../ports/workspace-file-desktop-actions'
import { WorkspaceFileService } from '../ports/workspace-file-service'
import { validateProjectPath } from '../utils/project-path-validation'
import { assertBoundedDocumentEditWorkload } from '../utils/workspace-document-edit-workload'
import { fromWorkspaceFileReadWire } from '../utils/workspace-file-read-wire'
import { broadcastGitWorkingTreeChanged } from './git/working-tree-change-broadcast'
import { GuiSessionHostNotAttachedError } from './gui-session-host-not-attached-error'
import { hostHandle, RelayedHostResult, relayingHandle, typedHandle } from './typed-ipc'
import {
  installWorkspaceFileWatchRelay,
  unwatchWorkspaceFolder,
  watchWorkspaceFolder,
} from './workspace-file-watch-relay'
import { saveThroughHost } from './workspace-file-save-relay'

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
 * The Session Host drops its own Git status for the folder in the same step as a save or an
 * entry change; the window then tells every window that the tree changed, which is how the diff
 * panel forgets the diffs it remembered (`git:working-tree-changed`). It names the folder as the
 * renderer asked for it and, when that differs, as its real path.
 */
function announceTreeChanged(rawProjectPath: string) {
  return Effect.gen(function* () {
    broadcastGitWorkingTreeChanged(rawProjectPath)
    const projectPath = yield* validateProjectPath(rawProjectPath)
    if (projectPath && projectPath !== rawProjectPath) broadcastGitWorkingTreeChanged(projectPath)
  })
}

function savedFile(result: unknown) {
  return (
    typeof result === 'object' && result !== null && 'status' in result && result.status === 'saved'
  )
}

/** A save relayed to the Host, recovered from disk when its answer was lost. */
function saveRelayed(
  channel: 'workspace-files:write' | 'workspace-files:apply-document-edits',
  input: WorkspaceFileWriteInput | WorkspaceDocumentApplyInput,
) {
  return Effect.gen(function* () {
    const result = yield* Effect.tryPromise({
      try: () => saveThroughHost(channel, input),
      catch: (error) => error,
    })
    if (savedFile(result)) yield* announceTreeChanged(input.projectPath)
    return new RelayedHostResult(result)
  })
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
  relayingHandle('workspace-files:write', (_event, rawInput) =>
    Effect.suspend(() =>
      saveRelayed(
        'workspace-files:write',
        checkedSave('workspace-files:write', workspaceFileWriteInputSchema, rawInput),
      ),
    ),
  )
  relayingHandle('workspace-files:apply-document-edits', (_event, rawInput) =>
    Effect.suspend(() => {
      const input = checkedSave(
        'workspace-files:apply-document-edits',
        workspaceDocumentApplyInputSchema,
        rawInput,
      )
      assertBoundedDocumentEditWorkload(input)
      return saveRelayed('workspace-files:apply-document-edits', input)
    }),
  )
  for (const channel of [
    'workspace-files:create-entry',
    'workspace-files:move-entry',
    'workspace-files:duplicate-entry',
    'workspace-files:trash-entry',
  ] as const) {
    hostHandle(channel, {
      afterRemote: (_result, input) => announceTreeChanged(input.projectPath),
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
      const desktopActions = yield* WorkspaceFileDesktopActions
      yield* desktopActions.openFile({ ...input, projectPath })
    }),
  )

  typedHandle('workspace-files:open-absolute-external', (_event, rawInput) =>
    Effect.gen(function* () {
      const input = decodeUnknownOrThrow(workspaceAbsoluteFileExternalOpenInputSchema, rawInput)
      const desktopActions = yield* WorkspaceFileDesktopActions
      yield* desktopActions.openAbsoluteFile(input)
    }),
  )

  typedHandle('workspace-files:reveal-entry', (_event, rawProjectPath, rawPath) =>
    Effect.gen(function* () {
      const projectPath = yield* validatedProjectPath(rawProjectPath)
      const relativePath = decodeUnknownOrThrow(workspaceNonEmptyStringSchema, rawPath)
      const desktopActions = yield* WorkspaceFileDesktopActions
      yield* desktopActions.revealEntry({ projectPath, path: relativePath })
    }),
  )
}

export function registerWorkspaceFileHandlers() {
  registerHostWorkspaceFileHandlers()
  registerWorkspaceFileWatchHandlers()
  registerWindowWorkspaceFileHandlers()
}
