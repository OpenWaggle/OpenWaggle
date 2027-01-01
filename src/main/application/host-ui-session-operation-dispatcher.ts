import { match } from '@openwaggle/ts-match'
import { SupportedModelId } from '@shared/types/brand'
import type { HostUiRevision35Channel } from '@shared/types/host-ui-machine-channels/revision-35'
import type { HostBackedGuiChannel } from '@shared/types/host-ui-protocol'
import type { IpcInvokeArgs, IpcInvokeReturn } from '@shared/types/ipc'
import * as Effect from 'effect/Effect'
import type { DesktopServiceBroker } from '../ports/desktop-service-broker'
import type { InlineVisualizationService } from '../ports/inline-visualization-service'
import type { SessionOutputRetryRepository } from '../ports/session-output-retry-repository'
import type { SessionProjectionRepository } from '../ports/session-projection-repository'
import type { SessionRepository } from '../ports/session-repository'
import type { SessionResourceImageFetcher } from '../ports/session-resource-image-fetcher'
import type { SessionResourceImageValidator } from '../ports/session-resource-image-validator'
import type { SessionResourceRepository } from '../ports/session-resource-repository'
import type { SessionResourceStore } from '../ports/session-resource-store'
import type { SessionResourceThumbnailer } from '../ports/session-resource-thumbnailer'
import type { SessionSettingsRepository } from '../ports/session-settings-repository'
import type { TerminalService } from '../ports/terminal-service'
import type { ThinkingLevelDefaultService } from '../ports/thinking-level-default-service'
import type { SettingsService } from '../services/settings-service'
import {
  deleteArchivedSessions,
  listArchivedItemRefs,
  queryArchivedItems,
  setArchivedItems,
} from './host-ui-archived-items-operations'
import {
  listArchivedSessionBranchCatalogPage,
  listHiveSessionCatalogPage,
  listHiveTreeSessionCatalogPage,
  listSessionCatalogPage,
  listProjectUse,
  listSessionProjectPage,
  listSessionsByIds,
} from './host-ui-session-catalog-operations'
import {
  getSessionDetail,
  getSessionTree,
  getSessionWorkspace,
  getTurnDiff,
  getTurnDiffFiles,
  listTurnCheckpoints,
  listTurnDiffFiles,
  searchSessionTree,
} from './host-ui-session-data-operations'
import { readChatFolderFiles } from './host-ui-chat-folder-files'
import {
  acknowledgeKeptWorktreeNotices,
  claimKeptWorktreeNotices,
} from './host-ui-kept-worktree-notices'
import { moveChatToProjectFromDesktop } from './host-ui-chat-move-operation'
import {
  countOwnedChatFolders,
  createChat,
  readChatFolderContents,
} from './host-ui-chat-operations'
import {
  archiveSessionWithHive,
  deleteSession,
  unarchiveSessionWithHive,
} from './host-ui-hive-removal-operations'
import {
  beginProjectRemoval,
  createSession,
  dismissInterruptedRun,
  forkSession,
  mutateLocalUiSession,
  organizeSession,
  setAuthorizationMode,
} from './host-ui-session-lifecycle-operations'
import {
  getDefaultThinkingLevel,
  setDefaultThinkingLevel,
  setSessionModel,
  setSessionThinkingLevel,
} from './host-ui-session-model-operation'
import {
  invalid,
  requireArgCount,
  requiredString,
  requireOptionalArgCount,
  validateNavigateTreeOptions,
  validateSessionBranchId,
  validateSessionId,
  validateSessionNodeId,
  validateTreeUiStatePatch,
} from './host-ui-session-operation-validation'
import {
  listPinnedSessions,
  movePinnedSession,
  setSessionPinned,
} from './host-ui-session-pin-operations'
import {
  dispatchHostUiSessionResourceOperation,
  type HostUiSessionResourceChannel,
  isHostUiSessionResourceChannel,
  isSessionChannelOutsideMachineAreas,
} from './host-ui-session-resource-operation-dispatcher'
import { readSessionNoteChangeState, revertSessionNoteChange } from './host-ui-session-note-changes'
import {
  listSessionPendingReports,
  wakeSessionForPendingReportsOperation,
} from './host-ui-session-pending-reports'
import { listSavedNotesOfSessions } from './host-ui-session-saved-notes'
import { regenerateSessionTitleOperation } from './host-ui-session-title-operation'

const TWO_ARGUMENTS = 2
const THREE_ARGUMENTS = 3
const FOUR_ARGUMENTS = 4

export type HostBackedSessionGuiChannel = Exclude<
  Extract<HostBackedGuiChannel, `sessions:${string}`>,
  HostUiRevision35Channel
>

type SessionOperationServices =
  | SessionProjectionRepository
  | SessionRepository
  | SettingsService
  | SessionSettingsRepository
  | ThinkingLevelDefaultService
  | InlineVisualizationService
  | TerminalService
  | DesktopServiceBroker

type SessionResourceOperationServices =
  | SessionRepository
  | SessionOutputRetryRepository
  | SessionResourceImageFetcher
  | SessionResourceImageValidator
  | SessionResourceRepository
  | SessionResourceStore
  | SessionResourceThumbnailer

type NonResourceSessionGuiChannel = Exclude<
  HostBackedSessionGuiChannel,
  HostUiSessionResourceChannel
>

function dispatchSessionOperation(channel: HostBackedSessionGuiChannel, args: readonly unknown[]) {
  if (isHostUiSessionResourceChannel(channel)) {
    return dispatchHostUiSessionResourceOperation(channel, args)
  }
  return match(channel)
    .with('sessions:get-detail', () => getSessionDetail(args))
    .with('sessions:create', () => createSession(args))
    .with('sessions:create-chat', () => createChat(args))
    .with('sessions:move-to-project', () => moveChatToProjectFromDesktop(args))
    .with('sessions:fork-to-new', () => forkSession(args, 'before'))
    .with('sessions:clone-to-new', () => forkSession(args, 'at'))
    .with('sessions:dismiss-interrupted-run', () => dismissInterruptedRun(args))
    .with('sessions:chat-folder-contents', () => readChatFolderContents(args))
    .with('sessions:chat-folder-files', () => readChatFolderFiles(args))
    .with('sessions:owned-chat-folder-count', () => countOwnedChatFolders(args))
    .with('sessions:list-saved-notes', () => listSavedNotesOfSessions(args))
    .with('sessions:delete', () => deleteSession(args))
    .with('sessions:begin-project-removal', () => beginProjectRemoval(args))
    .with('sessions:archive', () => organizeFromArgs(args, 'archive'))
    .with('sessions:unarchive', () => organizeFromArgs(args, 'unarchive'))
    .with('sessions:update-title', () => updateSessionTitle(args))
    .with('sessions:regenerate-title', () => regenerateSessionTitleOperation(args))
    .with('sessions:set-authorization-mode', () => setAuthorizationMode(args))
    .with('sessions:set-model', () => setSessionModel(args))
    .with('sessions:set-thinking-level', () => setSessionThinkingLevel(args))
    .with('sessions:get-default-thinking-level', () => getDefaultThinkingLevel(args))
    .with('sessions:set-default-thinking-level', () => setDefaultThinkingLevel(args))
    .with('sessions:list-by-ids', () => listSessionsByIds(args))
    .with('sessions:list-page', () => listSessionCatalogPage(args))
    .with('sessions:list-projects', () => listSessionProjectPage(args))
    .with('sessions:project-use', () => listProjectUse(args))
    .with('sessions:list-hive-page', () => listHiveSessionCatalogPage(args))
    .with('sessions:list-hive-tree-page', () => listHiveTreeSessionCatalogPage(args))
    .with('sessions:list-pending-reports', () => listSessionPendingReports(args))
    .with('sessions:wake-for-pending-reports', () => wakeSessionForPendingReportsOperation(args))
    .with('sessions:claim-kept-worktree-notices', () => claimKeptWorktreeNotices(args))
    .with('sessions:acknowledge-kept-worktree-notices', () => acknowledgeKeptWorktreeNotices(args))
    .with('sessions:note-change-state', () => readSessionNoteChangeState(args))
    .with('sessions:revert-note-change', () => revertSessionNoteChange(args))
    .with('sessions:list-archived-branches', () => listArchivedSessionBranchCatalogPage(args))
    .with('sessions:query-archived-items', () => queryArchivedItems(args))
    .with('sessions:list-archived-item-refs', () => listArchivedItemRefs(args))
    .with('sessions:set-archived-items', () => setArchivedItems(args))
    .with('sessions:delete-archived-sessions', () => deleteArchivedSessions(args))
    .with('sessions:get-tree', () => getSessionTree(args))
    .with('sessions:get-workspace', () => getSessionWorkspace(args))
    .with('sessions:search-tree', () => searchSessionTree(args))
    .with('sessions:navigate-tree', () => navigateSessionTree(args))
    .with('sessions:rename-branch', () => renameSessionBranch(args))
    .with('sessions:archive-branch', 'sessions:restore-branch', (matchedChannel) =>
      setSessionBranchArchived(matchedChannel, args),
    )
    .with('sessions:update-tree-ui-state', () => updateSessionTreeUiState(args))
    .with('sessions:turn-checkpoints:list', () => listTurnCheckpoints(args))
    .with('sessions:turn-diff:get', () => getTurnDiff(args))
    .with('sessions:turn-diff-files:get', () => getTurnDiffFiles(args))
    .with('sessions:turn-diff-files:list', () => listTurnDiffFiles(args))
    .with('sessions:pins:list', () => listPinnedSessions(args))
    .with('sessions:pins:pin', 'sessions:pins:unpin', (matchedChannel) =>
      setSessionPinned(matchedChannel, args),
    )
    .with('sessions:pins:move', () => movePinnedSession(args))
    .exhaustive()
}

function organizeFromArgs(args: readonly unknown[], operation: 'archive' | 'unarchive') {
  return Effect.gen(function* () {
    yield* requireArgCount(args, 1)
    const sessionId = yield* validateSessionId(args[0])
    yield* operation === 'archive'
      ? archiveSessionWithHive(sessionId)
      : unarchiveSessionWithHive(sessionId)
  })
}

function updateSessionTitle(args: readonly unknown[]) {
  return Effect.gen(function* () {
    yield* requireArgCount(args, TWO_ARGUMENTS)
    const sessionId = yield* validateSessionId(args[0])
    const title = typeof args[1] === 'string' ? args[1] : yield* invalid('Title must be a string.')
    yield* organizeSession({ operation: 'rename', sessionId, title }, 'session-renamed')
  })
}

function navigateSessionTree(args: readonly unknown[]) {
  return Effect.gen(function* () {
    yield* requireOptionalArgCount(args, THREE_ARGUMENTS, FOUR_ARGUMENTS)
    const sessionId = yield* validateSessionId(args[0])
    const model = SupportedModelId(yield* requiredString(args[1], 'Session model'))
    const targetNodeId = yield* validateSessionNodeId(args[TWO_ARGUMENTS])
    const options = yield* validateNavigateTreeOptions(args[THREE_ARGUMENTS])
    const response = yield* mutateLocalUiSession({
      operation: 'navigate-tree',
      sessionId,
      model,
      targetNodeId,
      ...(options ? { options } : {}),
    })
    return response.navigation ?? { cancelled: true }
  })
}

function renameSessionBranch(args: readonly unknown[]) {
  return Effect.gen(function* () {
    yield* requireArgCount(args, THREE_ARGUMENTS)
    const sessionId = yield* validateSessionId(args[0])
    const branchId = yield* validateSessionBranchId(args[1])
    if (typeof args[TWO_ARGUMENTS] !== 'string') {
      return yield* invalid('Session branch name must be a string.')
    }
    const name = args[TWO_ARGUMENTS].trim()
    if (!name) return yield* invalid('Session branch name must be non-empty.')
    yield* mutateLocalUiSession({ operation: 'rename-branch', sessionId, branchId, name })
  })
}

function setSessionBranchArchived(
  channel: 'sessions:archive-branch' | 'sessions:restore-branch',
  args: readonly unknown[],
) {
  return Effect.gen(function* () {
    yield* requireArgCount(args, TWO_ARGUMENTS)
    const sessionId = yield* validateSessionId(args[0])
    const branchId = yield* validateSessionBranchId(args[1])
    yield* mutateLocalUiSession({
      operation: channel === 'sessions:archive-branch' ? 'archive-branch' : 'restore-branch',
      sessionId,
      branchId,
    })
  })
}

function updateSessionTreeUiState(args: readonly unknown[]) {
  return Effect.gen(function* () {
    yield* requireArgCount(args, TWO_ARGUMENTS)
    const sessionId = yield* validateSessionId(args[0])
    const patch = yield* validateTreeUiStatePatch(args[1])
    yield* mutateLocalUiSession({ operation: 'update-tree-ui-state', sessionId, patch })
  })
}

export function isHostBackedSessionGuiChannel(
  channel: HostBackedGuiChannel,
): channel is HostBackedSessionGuiChannel {
  return isSessionChannelOutsideMachineAreas(channel)
}

export function dispatchHostBackedSessionGuiOperation<C extends HostUiSessionResourceChannel>(
  channel: C,
  args: IpcInvokeArgs<C>,
): Effect.Effect<IpcInvokeReturn<C>, unknown, SessionResourceOperationServices>
export function dispatchHostBackedSessionGuiOperation<C extends NonResourceSessionGuiChannel>(
  channel: C,
  args: IpcInvokeArgs<C>,
): Effect.Effect<IpcInvokeReturn<C>, unknown, SessionOperationServices>
export function dispatchHostBackedSessionGuiOperation(
  channel: HostBackedSessionGuiChannel,
  args: readonly unknown[],
): Effect.Effect<unknown, unknown, SessionOperationServices | SessionResourceOperationServices>
export function dispatchHostBackedSessionGuiOperation(
  channel: HostBackedSessionGuiChannel,
  args: readonly unknown[],
) {
  return dispatchSessionOperation(channel, args)
}
