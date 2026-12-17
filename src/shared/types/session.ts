import type { SchemaType } from '@shared/schema'
import type {
  archivedSessionsDeleteRequestOptionsSchema,
  pinnedSessionMoveSchema,
  sessionDeleteOptionsSchema,
  sessionDeleteRequestOptionsSchema,
  sessionNavigateTreeOptionsSchema,
  sessionTreeUiStatePatchSchema,
  sessionWorkspaceSelectionSchema,
  sessionWorktreePlanSchema,
} from '@shared/schemas/session-operation-requests'
import type { SessionTitleSource } from '../session-title-source'
import type { Message } from './agent'
import type { AgentAuthorizationMode } from './agent-authorization'
import type { RunMode } from './background-run'
import type { SessionBranchId, SessionId, SessionNodeId } from './brand'
import type { WorkspaceKind } from './git'
import type { HivePendingRequest } from './hive-next-actor'
import type { SupportedModelId } from './llm'
import type { DelegationState } from './session-collaboration'
import type { SessionMovedFromChat } from './session-moved-from-chat'
import type {
  SessionNode,
  SessionNodeKind,
  SessionTranscriptNode,
  SessionTreeNode,
} from './session-node'
import type { SessionDetailReadWindow, SessionTranscriptWindow } from './session-transcript-window'
import type { SessionLineageFacts } from './session-worker-runs'
import type { ThinkingLevel } from './settings'
import type { WaggleConfig } from './waggle'

export type { SessionNode, SessionNodeKind, SessionTranscriptNode, SessionTreeNode }

/** Per-session worktree birth plan persisted by the composer strip (WS1b). */
export type SessionWorktreePlan = SchemaType<typeof sessionWorktreePlanSchema>
export type SessionTreeUiStatePatch = SchemaType<typeof sessionTreeUiStatePatchSchema>
/** A request to reposition one pin between the neighbours it should land between. */
export type PinnedSessionMove = SchemaType<typeof pinnedSessionMoveSchema>
export type SessionWorkspaceSelection = SchemaType<typeof sessionWorkspaceSelectionSchema>
/** How the desktop user deletes a Session. */
export type SessionDeleteOptions = SchemaType<typeof sessionDeleteOptionsSchema>
/** What the window may ask for when it deletes a Session (`sessions:delete`). */
export type SessionDeleteRequestOptions = SchemaType<typeof sessionDeleteRequestOptionsSchema>
/** What the window may ask for when it deletes archived Sessions. */
export type ArchivedSessionsDeleteRequestOptions = SchemaType<
  typeof archivedSessionsDeleteRequestOptionsSchema
>

export type SessionNavigateTreeOptions = SchemaType<typeof sessionNavigateTreeOptionsSchema>

export type SessionFutureMode = 'standard' | 'waggle'
export type SessionTreeFilterMode = 'default' | 'no-tools' | 'user-only' | 'labeled-only' | 'all'

/** The lineage a Session summary carries; the next-actor facts come from the Host (ADR 0059). */
export interface SessionLineageSummary extends SessionLineageFacts {
  readonly role: 'queen' | 'worker' | 'independent'
  readonly parentSessionId?: SessionId
  readonly parentTitle?: string
  readonly hiveRootSessionId?: SessionId
  readonly directWorkerCount: number
  readonly activeDirectWorkerCount: number
  readonly delegationId?: string
  readonly delegationState?: DelegationState
  /**
   * While the Delegation is `needs_attention`: the reason of the transition into it, which the
   * Worker gave when it asked for help (`delegation_state`). It is the Worker agent's own text, cut
   * to `MAX_ATTENTION_REASON_LENGTH` characters by the Host.
   */
  readonly attentionReason?: string
  /** Navigation-only ancestry from the retired MCP task runner, never Host authority. */
  readonly historical?: boolean
}

export interface SessionDerivationSummary {
  readonly sourceSessionId: SessionId
  readonly sourceTitle?: string
  readonly sourceNodeId: SessionNodeId
  readonly position: 'before' | 'at'
}

/** Durable state of the most recently updated Run for a Session. */
export interface SessionLatestRunSummary {
  readonly status:
    | 'starting'
    | 'active'
    | 'stopping'
    | 'completed'
    | 'failed'
    | 'interrupted'
    | 'interrupted-by-host-loss'
    | 'interrupted-by-interaction-timeout'
  readonly updatedAt: number
}

export interface SessionSummary {
  readonly id: SessionId
  readonly title: string
  readonly projectPath: string | null
  readonly messageCount?: number
  readonly archived?: boolean
  readonly createdAt: number
  readonly updatedAt: number
  readonly lastActiveNodeId?: SessionNodeId | null
  readonly lastActiveBranchId?: SessionBranchId | null
  readonly branches?: readonly SessionBranch[]
  readonly treeUiState?: SessionTreeUiState | null
  /** Resolves this session's working path, so per-session git state can be shown in lists. */
  readonly workspaceKind?: WorkspaceKind
  readonly worktreePath?: string | null
  /** The Chat folder this Session works in; present only for a Chat (ADR 0076). */
  readonly chatFolderPath?: string
  readonly lineage?: SessionLineageSummary
  readonly derivation?: SessionDerivationSummary
  /** Persisted Run settlement used to rebuild renderer status after reconnect. */
  readonly latestRun?: SessionLatestRunSummary
  /** Creation time of the oldest outstanding non-notify agent interaction. */
  readonly pendingInteractionAt?: number
  /** What they ask of the person; an approval outranks a question. */
  readonly pendingInteractionKind?: HivePendingRequest
  /** Host time when the pending-interaction set was sampled, including when it was empty. */
  readonly pendingInteractionSnapshotAt?: number
  /**
   * Acquisition time of the earliest live Follow-up edit hold: the queue is waiting on the user's
   * edit (sidebar: "Waiting on your edit"). Sampled with the pending-interaction set.
   */
  readonly followUpEditHeldAt?: number
}

/** Opaque keyset page used by the GUI Session catalog. */
export interface SessionCatalogPage {
  readonly sessions: readonly SessionSummary[]
  readonly nextCursor?: string
}

/** Distinct Session project paths, ordered by path for bounded Settings discovery. */
export interface SessionProjectPage {
  readonly paths: readonly string[]
  readonly nextCursor?: string
}

export interface SessionInterruptedRun {
  readonly runId: string
  readonly sessionId: SessionId
  readonly branchId: SessionBranchId
  readonly runMode: RunMode
  readonly model: SupportedModelId
  readonly interruptedAt: number
}

export interface SessionDetail extends SessionDetailReadWindow {
  readonly id: SessionId
  readonly title: string
  /** Where the title came from (ADR 0043); absent where the store does not read it. */
  readonly titleSource?: SessionTitleSource
  readonly projectPath: string | null
  readonly piSessionId?: string
  readonly piSessionFile?: string
  readonly messages: Message[]
  readonly waggleConfig?: WaggleConfig
  readonly archived?: boolean
  readonly createdAt: number
  readonly updatedAt: number
  /** Workspace kind (ADR 0010); defaults to 'local'. */
  readonly workspaceKind?: WorkspaceKind
  /** Path of this session's Session worktree when in worktree mode. */
  readonly worktreePath?: string | null
  /** The Chat folder this Session works in; present only for a Chat (ADR 0076). */
  readonly chatFolderPath?: string
  /** Set when this Session was a Chat the person moved to a project (ADR 0076). */
  readonly movedFromChat?: SessionMovedFromChat
  /** Chosen Worktree base ref for birth (ADR 0010); defaults to current branch. */
  readonly worktreeBaseRef?: string | null
  /** When true, the Session worktree is forked from origin/<baseRef>. */
  readonly worktreeStartFromOrigin?: boolean
  /** Authorization mode used by this session's runs. */
  readonly authorizationMode?: AgentAuthorizationMode
  /** Immutable model selected by this Session's persisted execution profile. */
  readonly executionModel?: SupportedModelId
  /**
   * The Session thinking level its next Run uses (clamped to the model when the Run starts). It
   * changes only while no Run is active, and never changes another Session.
   */
  readonly executionThinkingLevel?: ThinkingLevel
  /** Conversation position the Session resumes from; see {@link SessionResumePosition}. */
  readonly resumePosition?: SessionResumePosition
  /**
   * Set for a Pi session OpenWaggle discovered rather than created (ADR 0051): its node ids are
   * its Pi entry ids under this prefix, because such a file may share entry ids with another
   * Session's (a `pi` CLI fork copies them) and OpenWaggle never rewrites it.
   */
  readonly piEntryNodeIdPrefix?: string
  /**
   * The working directory a discovered Pi session ran in, when it is a folder inside the project.
   * Runs continue there, as `pi --resume` would; the Workspace is still the project (ADR 0051).
   */
  readonly piSessionCwd?: string
  /**
   * Set when an opened Session's Pi file was deleted outside OpenWaggle: for a discovered Session,
   * why it cannot be continued, as its Runs are refused; for one OpenWaggle created, that its next
   * message starts a new transcript. Only a Session read for the chat view carries it.
   */
  readonly piSessionFileDeleted?: string
  /**
   * Set when the Session's Pi file's latest prompt came from outside OpenWaggle, such as the `pi`
   * CLI: sending from the composer first asks whether to continue it in OpenWaggle or keep running
   * it in pi (ADR 0051). Only a Session read for the chat view while it is idle carries it.
   */
  readonly piSessionLastPromptOutside?: true
  /** Node mutation revision when read, for the next `SessionDetailCursor` (D5). */
  readonly nodeMutationRevision?: number
}

/**
 * The outcome of setting a Session's thinking level. It changes only while the Session has no
 * starting, active, or stopping Run; `session_run_active` refuses it otherwise.
 */
export type SessionThinkingLevelChange =
  | { readonly changed: true }
  | { readonly changed: false; readonly code: 'session_run_active' | 'session_profile_not_found' }

/**
 * The conversation position selected in the projection (the active branch head, or the node a
 * branch switch or retry navigated to), with the number of Pi entries the projection had seen.
 *
 * Pi keeps its tree position in memory and reopens a session file at its last entry, so a
 * selection made by one Pi operation is lost by the next. Pi operations restore this position
 * instead, but only while the Pi file still holds exactly `piEntryCount` entries: a file with
 * entries the projection has not seen is newer than the selection and keeps its own position.
 */
export interface SessionResumePosition {
  readonly nodeId: SessionNodeId
  readonly piEntryCount: number
}

export interface SessionBranch {
  readonly id: SessionBranchId
  readonly sessionId: SessionId
  readonly sourceNodeId: SessionNodeId | null
  readonly headNodeId: SessionNodeId | null
  readonly name: string
  readonly isMain: boolean
  readonly archived?: boolean
  readonly archivedAt?: number | null
  readonly interruptedRun?: SessionInterruptedRun
  readonly createdAt: number
  readonly updatedAt: number
}

export interface SessionBranchState {
  readonly branchId: SessionBranchId
  readonly futureMode: SessionFutureMode
  readonly waggleConfig?: WaggleConfig
  readonly lastActiveAt: number
  readonly uiStateJson: string
}

export interface SessionTreeUiState {
  readonly sessionId: SessionId
  readonly expandedNodeIds: readonly SessionNodeId[]
  readonly expandedNodeIdsTouched: boolean
  readonly branchesSidebarCollapsed: boolean
  /** Durable read receipt for terminal Run state. */
  readonly lastVisitedAt?: number
  readonly updatedAt: number
}

/**
 * A Pinned session: one session the user marked for quick access.
 *
 * `sortKey` is a fractional index string carrying the user's Manual order, not a
 * position integer (ADR 0019), so moving one pin writes only that pin's row.
 */
export interface PinnedSession {
  readonly sessionId: SessionId
  readonly pinnedAt: number
  readonly sortKey: string
}

/** A Session's tree as the desktop window reads it, without node content (see `SessionTreeNode`). */
export interface SessionTree {
  readonly session: SessionSummary
  readonly nodes: readonly SessionTreeNode[]
  readonly branches: readonly SessionBranch[]
  readonly branchStates: readonly SessionBranchState[]
  readonly uiState: SessionTreeUiState | null
}

/** A Session's tree with every node's content, as the Host reads it from its projection. */
export interface SessionContentTree extends SessionTree {
  readonly nodes: readonly SessionNode[]
}

export interface SessionCopyToNewResult {
  readonly session?: SessionDetail
  readonly editorText?: string
  readonly cancelled: boolean
}

export interface SessionTranscriptEntry {
  readonly node: SessionTranscriptNode
  readonly branchId?: SessionBranchId | null
  readonly isActive: boolean
  /** Message left out: the caller holds it at this revision (`SessionWorkspaceRequest`). */
  readonly contentOmitted?: true
}

export interface SessionWorkspace {
  readonly tree: SessionTree
  readonly activeBranchId: SessionBranchId | null
  readonly activeNodeId: SessionNodeId | null
  readonly activeBranchState?: SessionBranchState
  readonly transcriptPath: readonly SessionTranscriptEntry[]
  /** Present when the read asked for a window: the path holds only its newest part. */
  readonly transcriptWindow?: SessionTranscriptWindow
  /** The Session's node mutation revision when read; bumps whenever an existing node changes. */
  readonly nodeMutationRevision?: number
}

/** A workspace with every path node's full content, as the Host builds it. */
export interface SessionContentWorkspace extends SessionWorkspace {
  readonly tree: SessionContentTree
  readonly transcriptPath: readonly (SessionTranscriptEntry & { readonly node: SessionNode })[]
}
