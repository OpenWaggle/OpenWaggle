import type { ProjectUse } from './project-use'
import type { AgentAuthorizationMode } from './agent-authorization'
import type {
  ArchivedItemRefsPage,
  ArchivedItemsChange,
  ArchivedItemsChangeResult,
  ArchivedItemsPage,
  ArchivedItemsQuery,
  ArchivedItemsRefsQuery,
  ArchivedSessionsDeletionResult,
} from './archived-items'
import type { SessionBranchId, SessionId, SessionNodeId } from './brand'
import type {
  ChatFolderFiles,
  KeptWorktreeClaim,
  OwnedChatFolder,
  SessionDeletionResult,
} from './chat-folder'
import type { SupportedModelId } from './llm'
import type { SessionSavedNote } from './memory'
import type {
  NoteChangeReference,
  NoteChangeState,
  RevertNoteChangeInput,
  RevertNoteChangeResult,
} from './memory'
import type {
  SessionCatalogPage,
  ArchivedSessionsDeleteRequestOptions,
  SessionCopyToNewResult,
  SessionDeleteRequestOptions,
  SessionDetail,
  SessionNavigateTreeOptions,
  SessionProjectPage,
  SessionSummary,
  SessionThinkingLevelChange,
  SessionTree,
  SessionTreeUiStatePatch,
  SessionWorkspace,
  SessionWorkspaceSelection,
  SessionWorktreePlan,
} from './session'
import type { HiveSessionCatalogPage, HiveTreeSessionCatalogPage } from './session-hive-catalog'
import type { SessionPendingReport, WakeForPendingReportsResult } from './session-pending-report'
import type { SessionTitleRegenerationResult } from './session-title'
import type { SessionDetailCursor, SessionWorkspaceRequest } from './session-transcript-window'
import type { SessionTreeSearchCursor, SessionTreeSearchPage } from './session-tree-search'
import type { ThinkingLevel } from './settings'

export interface IpcSessionInvokeChannelMap {
  /** With a cursor, a detail whose nodes were only appended to returns only the new messages. */
  'sessions:get-detail': {
    args: [id: SessionId, cursor?: SessionDetailCursor]
    return: SessionDetail | null
  }
  'sessions:create': {
    /**
     * `thinkingLevel` is the level the new Session starts at, stored on it alone: unlike a
     * desktop pick on an existing Session it never changes Pi's global default.
     */
    args: [
      projectPath: string,
      worktreePlan?: SessionWorktreePlan,
      model?: SupportedModelId,
      thinkingLevel?: ThinkingLevel,
    ]
    return: SessionDetail
  }
  /**
   * Creates a Chat, a Session with no project, in a Chat folder named from `firstMessage`, which
   * the caller sends next as the Chat's first message (ADR 0076).
   */
  'sessions:create-chat': {
    args: [firstMessage: string, model?: SupportedModelId, thinkingLevel?: ThinkingLevel]
    return: SessionDetail
  }
  /**
   * Moves a Chat the person started to a project, once: the same Session, now in the project's
   * opened checkout, with its Chat folder kept (ADR 0076).
   */
  'sessions:move-to-project': {
    args: [sessionId: SessionId, projectPath: string]
    return: SessionDetail
  }
  'sessions:fork-to-new': {
    args: [sessionId: SessionId, model: SupportedModelId, targetNodeId: SessionNodeId]
    return: SessionCopyToNewResult
  }
  'sessions:clone-to-new': {
    args: [sessionId: SessionId, model: SupportedModelId, targetNodeId: SessionNodeId]
    return: SessionCopyToNewResult
  }
  'sessions:dismiss-interrupted-run': {
    args: [sessionId: SessionId, runId: string]
    return: undefined
  }
  /**
   * The Chat folder the Session owns and how many files it holds, which the delete dialog names,
   * or null when the Session owns none (ADR 0076).
   */
  'sessions:chat-folder-contents': {
    args: [id: SessionId]
    return: OwnedChatFolder | null
  }
  /**
   * The notes these Sessions saved, which their delete confirmation offers to delete too (#622).
   * Empty when Memory has no notes store or it cannot be read.
   */
  'sessions:list-saved-notes': {
    args: [sessionIds: SessionId[]]
    return: SessionSavedNote[]
  }
  /**
   * How many of the Sessions own a Chat folder, which deleting them moves to the Trash, for the
   * confirmation of a delete of several Sessions or of a project's (ADR 0076).
   */
  'sessions:owned-chat-folder-count': {
    args: [ids: readonly SessionId[]]
    return: number
  }
  /**
   * The files in the Chat folder the Session works in, or else the one it owns, for the header's
   * Files button; null when it has none (ADR 0076).
   */
  'sessions:chat-folder-files': {
    args: [id: SessionId]
    return: ChatFolderFiles | null
  }
  /**
   * `removingProject` deletes the Session as part of removing its project: a Pi session discovered
   * from the `pi` CLI keeps its file and is listed again if the folder is added back (ADR 0051).
   */
  'sessions:delete': {
    args: [id: SessionId, options?: SessionDeleteRequestOptions]
    return: SessionDeletionResult
  }
  /**
   * The desktop app is about to remove a project and read the Sessions it deletes: Pi session
   * discovery stops listing the project's `pi` sessions until the removal is done (ADR 0051).
   */
  'sessions:begin-project-removal': { args: [projectPath: string]; return: undefined }
  'sessions:archive': { args: [id: SessionId]; return: undefined }
  'sessions:unarchive': { args: [id: SessionId]; return: undefined }
  'sessions:update-title': { args: [id: SessionId, title: string]; return: undefined }
  /** Ask the Title model for a new title from the whole history and apply it (ADR 0043). */
  'sessions:regenerate-title': {
    args: [id: SessionId]
    return: SessionTitleRegenerationResult
  }
  /** `null` clears the session override so the session inherits again. */
  'sessions:set-authorization-mode': {
    args: [id: SessionId, mode: AgentAuthorizationMode | null]
    return: undefined
  }
  /** Switch the model the Session's next Run uses; refused while a Run is active. */
  'sessions:set-model': { args: [id: SessionId, model: SupportedModelId]; return: undefined }
  /**
   * Set the Session thinking level its next Run uses, as the desktop user: refused while a Run is
   * active, and also made Pi's global default for new Sessions.
   */
  'sessions:set-thinking-level': {
    args: [id: SessionId, level: ThinkingLevel]
    return: SessionThinkingLevelChange
  }
  /** Pi's global default thinking level, where every new Session starts (never a project one). */
  'sessions:get-default-thinking-level': { args: []; return: ThinkingLevel }
  /** Set Pi's global default thinking level, for a Session that does not exist yet. */
  'sessions:set-default-thinking-level': { args: [level: ThinkingLevel]; return: undefined }
  'sessions:list-by-ids': { args: [sessionIds: SessionId[]]; return: SessionSummary[] }
  'sessions:list-page': {
    args: [archived: boolean, limit: number, cursor?: string]
    return: SessionCatalogPage
  }
  'sessions:list-projects': {
    args: [limit: number, cursor?: string, search?: string]
    return: SessionProjectPage
  }
  /** **Project use** (CONTEXT.md) of every project with a Session in the last 30 days. */
  'sessions:project-use': { args: []; return: readonly ProjectUse[] }
  'sessions:list-hive-page': {
    args: [sessionId: SessionId, limit: number, cursor?: string]
    return: HiveSessionCatalogPage
  }
  'sessions:list-hive-tree-page': {
    args: [sessionId: SessionId, limit: number, cursor?: string]
    return: HiveTreeSessionCatalogPage
  }
  /**
   * The worktrees that Session deletion recovery kept because their project folder no longer
   * exists (#634), claimed by one window at a time: the window that claims them names them.
   */
  'sessions:claim-kept-worktree-notices': { args: []; return: KeptWorktreeClaim }
  /**
   * The window named the worktrees of a claim, so they are no longer held. False when the claim
   * ran out first and they went back to the windows.
   */
  'sessions:acknowledge-kept-worktree-notices': { args: [claimId: string]; return: boolean }
  /** Reports sent to the Session that no model request has read yet, oldest first. */
  'sessions:list-pending-reports': { args: [sessionId: SessionId]; return: SessionPendingReport[] }
  /** Start a Host wake Run on an idle Session so it reads its pending reports (ADR 0059). */
  'sessions:wake-for-pending-reports': {
    args: [sessionId: SessionId]
    return: WakeForPendingReportsResult
  }
  /** Where a `save_note` change shown in the Session's conversation stands now (#622). */
  'sessions:note-change-state': { args: [reference: NoteChangeReference]; return: NoteChangeState }
  /** Undo or Restore of a `save_note` change from its row in the Session's conversation (#622). */
  'sessions:revert-note-change': {
    args: [input: RevertNoteChangeInput]
    return: RevertNoteChangeResult
  }
  'sessions:list-archived-branches': {
    args: [limit: number, cursor?: string]
    return: SessionCatalogPage
  }
  /** One page of the Archived items page, with its Archive facet counts. */
  'sessions:query-archived-items': { args: [query: ArchivedItemsQuery]; return: ArchivedItemsPage }
  /** The Archived items a filter matches, for Select all. */
  'sessions:list-archived-item-refs': {
    args: [query: ArchivedItemsRefsQuery]
    return: ArchivedItemRefsPage
  }
  /** Restores many Archived items at once, or archives them again to undo a restore. */
  'sessions:set-archived-items': {
    args: [change: ArchivedItemsChange]
    return: ArchivedItemsChangeResult
  }
  /** Permanently deletes the given sessions that are still archived. */
  'sessions:delete-archived-sessions': {
    args: [sessionIds: SessionId[], options?: ArchivedSessionsDeleteRequestOptions]
    return: ArchivedSessionsDeletionResult
  }
  'sessions:get-tree': { args: [sessionId: SessionId]; return: SessionTree | null }
  'sessions:get-workspace': {
    args: [
      sessionId: SessionId,
      selection?: SessionWorkspaceSelection,
      request?: SessionWorkspaceRequest,
    ]
    return: SessionWorkspace | null
  }
  /**
   * The Session tree nodes whose content, metadata or transcript text contains `query`
   * (whitespace collapsed, case folded): the tree itself carries no content. Given the cursor of
   * the previous search for the same query, only nodes appended since are read while no node
   * changed (`incremental`).
   */
  'sessions:search-tree': {
    args: [sessionId: SessionId, query: string, after?: SessionTreeSearchCursor]
    return: SessionTreeSearchPage
  }
  'sessions:navigate-tree': {
    args: [
      sessionId: SessionId,
      model: SupportedModelId,
      targetNodeId: SessionNodeId,
      options?: SessionNavigateTreeOptions,
    ]
    return: { editorText?: string; cancelled: boolean }
  }
  'sessions:rename-branch': {
    args: [sessionId: SessionId, branchId: SessionBranchId, name: string]
    return: undefined
  }
  'sessions:archive-branch': {
    args: [sessionId: SessionId, branchId: SessionBranchId]
    return: undefined
  }
  'sessions:restore-branch': {
    args: [sessionId: SessionId, branchId: SessionBranchId]
    return: undefined
  }
  'sessions:update-tree-ui-state': {
    args: [sessionId: SessionId, patch: SessionTreeUiStatePatch]
    return: undefined
  }
}
