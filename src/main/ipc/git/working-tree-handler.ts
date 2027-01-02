import { decodeUnknownOrThrow, Schema } from '@shared/schema'
import { gitWorkingTreeMutatePayloadSchema } from '@shared/schemas/git-requests'
import { WorkingPath } from '@shared/types/brand'
import type {
  GitRevertAllCandidate,
  GitWorkingTreeMutatePayload,
  GitWorkingTreeMutationResult,
} from '@shared/types/git'
import * as Effect from 'effect/Effect'
import { GuiSessionCommandNotAttachedError } from '../../application/gui-session-command'
import { invokeConfiguredHostUi } from '../../application/gui-session-command-router'
import { browserWindowFromWebContents, showMessageBox } from '../../desktop-ui'
import type { MessageBoxRequest } from '../../ports/desktop-shell/dialogs'
import type { IpcInvocation } from '../../ports/desktop-shell/ipc-transport'
import { hostHandle, RelayedHostResult, relayingHandle } from '../typed-ipc'
import { broadcastGitWorkingTreeChanged } from './working-tree-change-broadcast'

const REVERT_ALL_CONFIRMATION_DETAIL =
  'This resets all tracked and staged changes to HEAD and permanently deletes untracked files and folders. Ignored files and nested Git repositories are kept. If a file, folder or nested repository that Git does not track is in the way of a tracked file Revert all has to restore, nothing is changed. This cannot be undone.'

/** When the effective `status.showUntrackedFiles` is `no` (usually the global config): the revert keeps them. */
const REVERT_ALL_KEEPS_UNTRACKED_DETAIL =
  'This resets all tracked and staged changes to HEAD. Untracked files are kept, because your Git settings set status.showUntrackedFiles to no, and so are ignored files and nested Git repositories. If a file, folder or nested repository that Git does not track is in the way of a tracked file Revert all has to restore, nothing is changed. This cannot be undone.'

const revertAllCandidateSchema = Schema.Struct({
  fingerprint: Schema.NullOr(Schema.String),
  wholeRepository: Schema.Boolean,
  keepsUntrackedFiles: Schema.optionalKey(Schema.Boolean),
})

type RevertAllScope = Pick<GitRevertAllCandidate, 'wholeRepository' | 'keepsUntrackedFiles'>

const workingPathSchema = Schema.String

/**
 * Name the real scope when the opened folder is not the repository root.
 *
 * The mutation is re-based onto the root and uses whole-repository pathspecs, so opening
 * `/repo/packages/app` and confirming discards changes and deletes untracked files anywhere under
 * `/repo` - verified against real git. The dialog is the only gate on the one irreversible action
 * in this feature, so it has to say which tree it is about to reset.
 */
function revertAllDetail(scope: RevertAllScope) {
  const detail =
    scope.keepsUntrackedFiles === true
      ? REVERT_ALL_KEEPS_UNTRACKED_DETAIL
      : REVERT_ALL_CONFIRMATION_DETAIL
  return scope.wholeRepository
    ? `This affects the whole repository, including files outside the folder you opened. ${detail}`
    : detail
}

async function confirmRevertAll(event: IpcInvocation, scope: RevertAllScope) {
  const dialogOptions = {
    type: 'warning',
    buttons: ['Cancel', 'Confirm'],
    defaultId: 0,
    cancelId: 0,
    message: 'Revert all changes?',
    detail: revertAllDetail(scope),
  } satisfies MessageBoxRequest
  const confirmation = await showMessageBox(
    browserWindowFromWebContents(event.sender),
    dialogOptions,
  )
  return confirmation.response === 1
}

/**
 * The Session Host reads the tree, this window asks the person, and the Host reverts only if the
 * tree is still what they confirmed (ADR 0079). A Host cannot show a dialog.
 */
function revertWorkingTreeEffect(event: IpcInvocation, rawPath: unknown) {
  return Effect.gen(function* () {
    const workingPath = WorkingPath(decodeUnknownOrThrow(workingPathSchema, rawPath))
    const remoteCandidate = yield* Effect.promise(() =>
      invokeConfiguredHostUi('git:working-tree:revert-all-candidate', [workingPath]),
    )
    if (!remoteCandidate.handled) return yield* Effect.fail(new GuiSessionCommandNotAttachedError())
    const candidate = decodeUnknownOrThrow(revertAllCandidateSchema, remoteCandidate.result)
    const confirmed = yield* Effect.promise(() => confirmRevertAll(event, candidate))
    if (!confirmed) {
      return {
        ok: false,
        code: 'cancelled',
        message: 'Revert all cancelled.',
      } satisfies GitWorkingTreeMutationResult
    }
    const remoteRevert = yield* Effect.promise(() =>
      invokeConfiguredHostUi('git:working-tree:revert-all-confirmed', [
        workingPath,
        candidate.fingerprint,
      ]),
    )
    if (!remoteRevert.handled) return yield* Effect.fail(new GuiSessionCommandNotAttachedError())
    broadcastGitWorkingTreeChanged(workingPath)
    return new RelayedHostResult(remoteRevert.result)
  })
}

async function confirmRevertItem(event: IpcInvocation, payload: GitWorkingTreeMutatePayload) {
  const isFile = payload.action === 'revert-file'
  const dialogOptions = {
    type: 'warning',
    buttons: ['Cancel', 'Confirm'],
    defaultId: 0,
    cancelId: 0,
    message: isFile ? `Revert ${payload.filePath}?` : `Revert change in ${payload.filePath}?`,
    detail: isFile
      ? 'This discards local changes to this file and cannot be undone.'
      : 'This discards the selected change in this file and cannot be undone.',
  } satisfies MessageBoxRequest
  const confirmation = await showMessageBox(
    browserWindowFromWebContents(event.sender),
    dialogOptions,
  )
  return confirmation.response === 1
}

function mutateWorkingTreeEffect(event: IpcInvocation, rawPath: unknown, rawPayload: unknown) {
  return Effect.gen(function* () {
    const workingPath = WorkingPath(decodeUnknownOrThrow(workingPathSchema, rawPath))
    const payload = decodeUnknownOrThrow(gitWorkingTreeMutatePayloadSchema, rawPayload)
    if (payload.action === 'revert-file' || payload.action === 'revert-hunk') {
      const confirmed = yield* Effect.promise(() => confirmRevertItem(event, payload))
      if (!confirmed) {
        return {
          ok: false,
          code: 'cancelled',
          message: 'Revert cancelled.',
        } satisfies GitWorkingTreeMutationResult
      }
    }
    const remoteResult = yield* Effect.promise(() =>
      invokeConfiguredHostUi('git:working-tree:mutate', [workingPath, payload]),
    )
    if (!remoteResult.handled) return yield* Effect.fail(new GuiSessionCommandNotAttachedError())
    broadcastGitWorkingTreeChanged(workingPath)
    return new RelayedHostResult(remoteResult.result)
  })
}

export function registerGitWorkingTreeHandlers() {
  hostHandle('git:working-tree:stage-all', {
    // Staging changed the tree whatever the answer, as before: every window re-reads it.
    afterRemote: (_result, workingPath) =>
      Effect.sync(() => broadcastGitWorkingTreeChanged(workingPath)),
  })
  relayingHandle('git:working-tree:revert-all', revertWorkingTreeEffect)
  relayingHandle('git:working-tree:mutate', mutateWorkingTreeEffect)
}
