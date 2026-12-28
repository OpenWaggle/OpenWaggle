import type { SessionId, SessionNodeId } from '@shared/types/brand'
import type { SessionBranch, SessionSummary, SessionTree } from '@shared/types/session'
import type { SidebarProjectGroup } from '../lib/sidebar-project-groups'
import type { SidebarRowState } from '../lib/sidebar-row-state'
import type { QueenWorkerAttention } from '../lib/worker-attention'

export type SidebarView = 'chat' | 'page' | 'settings'

/** The keys the Search field hands to the search list; focus stays in the field (ADR 0093). */
export type SidebarSearchKey = 'ArrowDown' | 'ArrowUp' | 'Enter'

export interface SidebarDraftBranch {
  readonly sessionId: SessionId
  readonly sourceNodeId: SessionNodeId
}

/** What the person chose in a Session's delete confirmation besides deleting it. */
export interface SidebarSessionDeleteOptions {
  readonly deleteSavedNotes: boolean
}

export interface SidebarSessionActions {
  readonly select: (id: SessionId) => void
  /** With `deleteSavedNotes`, the notes the Session saved go too (#622). */
  readonly delete: (id: SessionId, options?: SidebarSessionDeleteOptions) => void
  readonly archive: (id: SessionId) => void
  readonly markUnread: (id: SessionId) => void
  readonly clone: (id: SessionId) => void
  /** Pin or unpin the session, depending on whether it is already a Pinned session. */
  readonly togglePin: (id: SessionId) => void
  /** Move the Session into its own window (`docs/specs/session-pop-out.md`, decision 3). */
  readonly popOut: (id: SessionId) => void
}

export interface SidebarBranchActions {
  readonly select: (sessionId: string, branch: SessionBranch) => void
  readonly rename: (sessionId: string, branch: SessionBranch, name: string) => void
  readonly archive: (sessionId: string, branch: SessionBranch) => void
  readonly toggle: (sessionId: SessionId, collapsed: boolean) => void
}

export interface SidebarProjectActions {
  readonly newSession: (path: string) => void
  readonly openInFinder: (path: string) => void
  readonly rename: (path: string, name: string) => void
  readonly archiveSessions: (
    path: string,
    sessions: readonly SidebarProjectGroup['sessions'][number][],
  ) => void
  readonly remove: (path: string) => void
  readonly toggleCollapsed: (path: string) => void
}

export interface SidebarProjectRenderState {
  readonly activeBranchId: SessionTree['session']['lastActiveBranchId']
  readonly activeSessionId: SessionId | null
  readonly activeSessionTree: SessionTree | null
  /** True when this project's sessions are hidden. Absent means expanded. */
  readonly isProjectCollapsed: (projectPath: string) => boolean
  readonly draftBranch: SidebarDraftBranch | null
  readonly draftSessionProjectPath: string | null
  /** The draft is what the main area shows; false while a Sidebar page is open over it. */
  readonly draftCurrent: boolean
  readonly projectPath: string | null
  /** How many of a Queen's hidden Workers need the user, keyed by the Queen's id (ADR 0051). */
  readonly workerAttentionOf: (queenId: string) => QueenWorkerAttention
  /** The Queen of the Hive the open Worker belongs to, for her secondary row highlight. */
  readonly activeHiveRootId: string | null
  /** Derived visible row state for each listed session (shared from `useSidebarRowStates`). */
  readonly stateOf: (session: SessionSummary) => SidebarRowState
  /** Live check for whether a Sidebar page is open over the chat area (ADR 0093). */
  readonly isOnSidebarPage?: () => boolean
}
