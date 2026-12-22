import type { MessageRole } from '@shared/types/agent'
import type {
  ArchivedItemRef,
  ArchivedItemRefsPage,
  ArchivedItemsPage,
  ArchivedItemsQuery,
  ArchivedItemsRefsQuery,
} from '@shared/types/archived-items'
import type { RunMode } from '@shared/types/background-run'
import type { SessionBranchId, SessionId } from '@shared/types/brand'
import type { HivePendingRequest } from '@shared/types/hive-next-actor'
import type { SupportedModelId } from '@shared/types/llm'
import type {
  SessionCatalogPage,
  SessionContentTree,
  SessionContentWorkspace,
  SessionNode,
  SessionNodeKind,
  SessionProjectPage,
  SessionSummary,
  SessionTreeUiStatePatch,
  SessionWorkspaceSelection,
} from '@shared/types/session'
import type { DelegationState } from '@shared/types/session-collaboration'
import type {
  HiveSessionCatalogPage,
  HiveTreeSessionCatalogPage,
} from '@shared/types/session-hive-catalog'
import type {
  SessionTreeSearchCursor,
  SessionTreeSearchPage,
} from '@shared/types/session-tree-search'
import type { WaggleConfig } from '@shared/types/waggle'
import { Context, type Effect } from 'effect'
import type { SessionProjectionRepositoryError } from '../errors'

export interface ProjectedSessionNodeInput {
  readonly id: string
  readonly parentId: string | null
  readonly piEntryType: string
  readonly kind: SessionNodeKind
  readonly role: MessageRole | null
  readonly timestampMs: number
  readonly contentJson: string
  readonly metadataJson: string
  readonly pathDepth: number
  readonly createdOrder: number
}

/**
 * How a Pi projection produced a snapshot's nodes (D6). Stored with the projection's file tail, so
 * a later projection keeps entries only from a projection made by the same entry-projection code.
 */
export interface PiSnapshotProjection {
  /** The Pi adapter's entry-projection version; bumped whenever an entry's projection changes. */
  readonly version: number
}

export interface PersistSessionSnapshotInput {
  readonly sessionId: SessionId
  readonly nodes: readonly ProjectedSessionNodeInput[]
  readonly activeNodeId: string | null
  readonly piSessionId: string
  readonly piSessionFile?: string
  readonly waggleConfig?: WaggleConfig
  /** Present when the nodes are a Pi projection; without it no recorded tail is reused. */
  readonly piProjection?: PiSnapshotProjection
}

/**
 * What a read takes of a Session's tool output. A Session's tool results hold every image and
 * file its tools read, which can be hundreds of megabytes against a few of everything else.
 * `bounded` leaves the output (result, details and nested calls) of each tool result larger than
 * `BOUNDED_TOOL_RESULT_CONTENT_BYTES` in the database and returns a one-line note as its result.
 * It suits a caller that reads the Session for its fields, its structure or its text.
 */
export interface SessionContentRead {
  readonly toolOutput: 'bounded'
}

/** The read of a caller that never shows or forwards a past tool's output. */
export const BOUNDED_TOOL_OUTPUT: SessionContentRead = { toolOutput: 'bounded' }

export interface UpdateSessionRuntimeInput {
  readonly sessionId: SessionId
  readonly piSessionId?: string
  readonly piSessionFile?: string
}

export interface PersistSessionActiveRunInput {
  readonly runId: string
  readonly sessionId: SessionId
  readonly branchId: SessionBranchId
  readonly runMode: RunMode
  readonly model: SupportedModelId
}

export interface SessionActiveRunIdentity {
  readonly sessionId: SessionId
  readonly runId: string
}

export interface SessionInterruptedRunScope {
  readonly sessionId: SessionId
  readonly branchId: SessionBranchId
}

export interface RecoverableSessionActiveRun {
  readonly runId: string
  readonly sessionId: SessionId
  readonly branchId: SessionBranchId
  readonly runMode: RunMode
  readonly model: SupportedModelId
}

export interface SessionRepositoryShape {
  readonly list: (
    limit?: number,
  ) => Effect.Effect<readonly SessionSummary[], SessionProjectionRepositoryError>
  /**
   * The sidebar's Queens and independent Sessions, never a Worker (ADR 0051, amended
   * 2026-12-22); `pendingRequests` decide the Workers a Hive root's line reports (ADR 0059).
   */
  readonly listCatalogPage: (
    archived: boolean,
    limit: number,
    cursor?: string,
    pendingRequests?: ReadonlyMap<string, HivePendingRequest>,
  ) => Effect.Effect<SessionCatalogPage, SessionProjectionRepositoryError>
  readonly listProjectPage: (
    limit: number,
    cursor?: string,
    search?: string,
    matchingDisplayNamePaths?: readonly string[],
  ) => Effect.Effect<SessionProjectPage, SessionProjectionRepositoryError>
  readonly hasActiveProjectPath: (
    paths: readonly string[],
  ) => Effect.Effect<boolean, SessionProjectionRepositoryError>
  /** With `pendingRequests`, a Hive root also carries the Workers its sidebar line reports. */
  readonly listByIds: (
    sessionIds: readonly SessionId[],
    pendingRequests?: ReadonlyMap<string, HivePendingRequest>,
  ) => Effect.Effect<readonly SessionSummary[], SessionProjectionRepositoryError>
  readonly listHiveCatalogPage: (
    sessionId: SessionId,
    limit: number,
    cursor?: string,
  ) => Effect.Effect<HiveSessionCatalogPage, SessionProjectionRepositoryError>
  /** `pendingRequests` are the Host's parked requests, for the Hive's Needs you count (ADR 0059). */
  readonly listHiveTreeCatalogPage: (
    sessionId: SessionId,
    limit: number,
    cursor?: string,
    pendingRequests?: ReadonlyMap<string, HivePendingRequest>,
  ) => Effect.Effect<HiveTreeSessionCatalogPage, SessionProjectionRepositoryError>
  readonly listArchivedBranchCatalogPage: (
    limit: number,
    cursor?: string,
  ) => Effect.Effect<SessionCatalogPage, SessionProjectionRepositoryError>
  readonly listArchivedBranches: (
    limit?: number,
  ) => Effect.Effect<readonly SessionSummary[], SessionProjectionRepositoryError>
  /** One page of the Archived items page, with its Archive facet counts. */
  readonly queryArchivedItems: (
    query: ArchivedItemsQuery,
  ) => Effect.Effect<ArchivedItemsPage, SessionProjectionRepositoryError>
  /** The Archived items a filter matches, for Select all. */
  readonly listArchivedItemRefs: (
    query: ArchivedItemsRefsQuery,
  ) => Effect.Effect<ArchivedItemRefsPage, SessionProjectionRepositoryError>
  /**
   * Each item's Archive time keyed by `archivedItemKey`, or null when it is not archived; an item
   * that does not exist has no entry.
   */
  readonly readArchivedItemStates: (
    refs: readonly ArchivedItemRef[],
  ) => Effect.Effect<ReadonlyMap<string, number | null>, SessionProjectionRepositoryError>
  /** Puts back the Archive times an Undo carries, on items that are archived. */
  readonly setArchiveTimes: (
    entries: readonly { readonly ref: ArchivedItemRef; readonly archivedAt: number }[],
  ) => Effect.Effect<void, SessionProjectionRepositoryError>
  /**
   * The Session and every Worker under it, in its own Hive and in retired task-runner lineage,
   * parents before their Workers (`depth` ascending); empty when the Session does not exist.
   */
  readonly listHiveSubtree: (
    sessionId: SessionId,
  ) => Effect.Effect<readonly HiveSubtreeMember[], SessionProjectionRepositoryError>
  /** Every node with its full content, unless `read` bounds the tool output. */
  readonly getTree: (
    sessionId: SessionId,
    read?: SessionContentRead,
  ) => Effect.Effect<SessionContentTree | null, SessionProjectionRepositoryError>
  /**
   * The Session's node mutation revision, which bumps whenever an existing node is updated or
   * deleted or one is inserted into history; null when the Session has no control state. Read it
   * before the nodes it labels, so content is never newer than the revision it is labelled with.
   */
  readonly getNodeMutationRevision: (
    sessionId: SessionId,
  ) => Effect.Effect<number | null, SessionProjectionRepositoryError>
  /**
   * Tree node ids whose content, metadata or transcript search text contains `query`, case
   * folded; after a cursor whose revision still holds, only among the nodes appended since.
   */
  readonly searchTreeNodes: (
    sessionId: SessionId,
    query: string,
    after?: SessionTreeSearchCursor,
  ) => Effect.Effect<SessionTreeSearchPage, SessionProjectionRepositoryError>
  readonly listResourceProjectionPage: (
    sessionId: SessionId,
    afterCreatedOrder: number,
    limit: number,
  ) => Effect.Effect<
    {
      readonly nodes: readonly SessionNode[]
      readonly throughCreatedOrder: number | null
      readonly hasMore: boolean
    },
    SessionProjectionRepositoryError
  >
  readonly getResourceProjectionNodes: (
    sessionId: SessionId,
    nodeIds: readonly string[],
  ) => Effect.Effect<readonly SessionNode[], SessionProjectionRepositoryError>
  readonly getWorkspace: (
    sessionId: SessionId,
    selection?: SessionWorkspaceSelection,
  ) => Effect.Effect<SessionContentWorkspace | null, SessionProjectionRepositoryError>
  readonly persistSnapshot: (
    input: PersistSessionSnapshotInput,
  ) => Effect.Effect<void, SessionProjectionRepositoryError>
  readonly updateRuntime: (
    input: UpdateSessionRuntimeInput,
  ) => Effect.Effect<void, SessionProjectionRepositoryError>
  readonly renameBranch: (
    sessionId: SessionId,
    branchId: SessionBranchId,
    name: string,
  ) => Effect.Effect<void, SessionProjectionRepositoryError>
  readonly archiveBranch: (
    sessionId: SessionId,
    branchId: SessionBranchId,
  ) => Effect.Effect<void, SessionProjectionRepositoryError>
  readonly restoreBranch: (
    sessionId: SessionId,
    branchId: SessionBranchId,
  ) => Effect.Effect<void, SessionProjectionRepositoryError>
  readonly updateTreeUiState: (
    sessionId: SessionId,
    patch: SessionTreeUiStatePatch,
  ) => Effect.Effect<void, SessionProjectionRepositoryError>
  readonly recordActiveRun: (
    input: PersistSessionActiveRunInput,
  ) => Effect.Effect<void, SessionProjectionRepositoryError>
  readonly clearActiveRun: (
    input: SessionActiveRunIdentity,
  ) => Effect.Effect<void, SessionProjectionRepositoryError>
  readonly clearInterruptedRuns: (
    input: SessionInterruptedRunScope,
  ) => Effect.Effect<void, SessionProjectionRepositoryError>
  readonly listActiveRunsForRecovery: () => Effect.Effect<
    readonly RecoverableSessionActiveRun[],
    SessionProjectionRepositoryError
  >
  readonly markActiveRunInterrupted: (
    input: SessionActiveRunIdentity,
  ) => Effect.Effect<void, SessionProjectionRepositoryError>
}

/**
 * The idempotency key prefix of an archive the desktop app made because the user archived a Session
 * above it in its Hive: `hive-archive:<that Session>:<unique id>`. Restoring that Session restores
 * the Workers whose latest archive is one of these.
 */
export const HIVE_ARCHIVE_IDEMPOTENCY_PREFIX = 'hive-archive:'

export function hiveArchiveIdempotencyPrefix(rootSessionId: SessionId) {
  return `${HIVE_ARCHIVE_IDEMPOTENCY_PREFIX}${rootSessionId}:`
}

/** One Session of a Hive subtree, read for archiving, restoring or deleting it as a whole. */
export interface HiveSubtreeMember {
  readonly sessionId: SessionId
  /** Null for the Session the subtree was read under. */
  readonly parentSessionId: SessionId | null
  /** 0 for the Session the subtree was read under; a Worker is deeper than its parent. */
  readonly depth: number
  readonly archived: boolean
  /**
   * The Session is archived, and its latest archive or restore is an archive made because the
   * subtree's root was archived (`hiveArchiveIdempotencyPrefix`).
   */
  readonly archivedWithRoot: boolean
  /** The Session has a Run that has not settled (`LIVE_RUN_STATUSES`). */
  readonly liveRun: boolean
  /** The state of the Delegation the Session works on; null when it has none. */
  readonly delegationState: DelegationState | null
  /** Under its parent only through retired task-runner lineage. */
  readonly historical: boolean
}

export class SessionRepository extends Context.Service<SessionRepository, SessionRepositoryShape>()(
  '@openwaggle/SessionRepository',
) {}
