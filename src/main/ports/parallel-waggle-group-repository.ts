/**
 * ParallelWaggleGroupRepository port: the Host-owned groups of peer root Sessions and their members
 * (ADR 0100), in `parallel_waggle_groups` and `parallel_waggle_members`. Every method fails only
 * when the database does, which the service treats as a defect.
 */
import type { AgentAuthorizationMode } from '@shared/types/agent-authorization'
import type { SessionId } from '@shared/types/brand'
import type { ParallelWaggleGroupId, ParallelWaggleMemberId } from '@shared/types/brand'
import type { SupportedModelId } from '@shared/types/llm'
import type { LocalSessionProfileScope } from '@shared/types/local-session-profile'
import type { SessionCapability } from '@shared/types/session-capability'
import type {
  ParallelWaggleFusionMode,
  ParallelWaggleMemberRole,
  ParallelWaggleMemberState,
  ParallelWaggleMemberWorkspace,
  ParallelWaggleWorkspaceMode,
} from '@shared/types/parallel-waggle'
import type { ThinkingLevel } from '@shared/types/settings'
import { Context, type Effect } from 'effect'

/** `waiting` for the automatic Fusion, `started` once claimed, `skipped` when too few Attempts finished. */
export type ParallelWaggleAutoFusionState = 'waiting' | 'started' | 'skipped'
export type ParallelWaggleGroupLifecycle = 'active' | 'archived' | 'dissolved'
/** `archived` and `detached` members stay as history and no longer belong to the group. */
export type ParallelWaggleMembership = 'active' | 'archived' | 'detached'

/** One stored prompt variant of a group: its label, prompt text and retained attachment copies. */
export interface ParallelWaggleStoredVariant {
  readonly label: string
  readonly promptText: string
  readonly attachmentIds: readonly string[]
}

/**
 * What the caller that started a group may do and where: the capabilities and scope `hive launch`
 * hands the Sessions it makes, and the directory it works in (ADR 0106). The Host builds every nested launch, fork and message of
 * the group from them, so an Attempt carries the restrictions the same caller's `hive launch`
 * would give it.
 */
export interface ParallelWaggleGroupAuthority {
  readonly capabilities: readonly SessionCapability[]
  readonly scope: LocalSessionProfileScope
  /** Where the caller works, which the lifecycle moves a root of the scope to a new Session from. */
  readonly workingDirectory?: string
}

export interface ParallelWaggleGroupRecord {
  readonly id: ParallelWaggleGroupId
  readonly idempotencyKey: string
  readonly projectPath: string | null
  readonly title: string
  readonly promptText: string
  /** Unbound copies of the prompt's attachments, kept so an added Attempt gets the same prompt. */
  readonly promptAttachmentIds: readonly string[]
  /** Stored A/B prompt variants when the group ran multiple prompts; empty for a single prompt. */
  readonly variants?: readonly ParallelWaggleStoredVariant[]
  readonly baseRef: string | null
  readonly baseCommit: string | null
  readonly workspace: ParallelWaggleWorkspaceMode
  readonly autoFuse: boolean
  readonly fusionModel: SupportedModelId | null
  readonly fusionThinkingLevel: ThinkingLevel
  readonly autoFusionState: ParallelWaggleAutoFusionState
  /** When the automatic Fusion was claimed, and the Fusion that claim planned (null until then). */
  readonly autoFusionClaimedAt: number | null
  readonly autoFusionMemberId: ParallelWaggleMemberId | null
  /**
   * The Authorization ceiling every Session the Host makes or messages for the group is held to:
   * the narrowest ceiling of the callers that started or changed it (ADR 0106). Null is a group the
   * person started, which nothing narrows.
   */
  readonly authorizationCeiling: AgentAuthorizationMode | null
  /**
   * The capabilities and scope of the callers that started or changed the group, narrowed as the
   * ceiling is (ADR 0106). Null is a group the person started, which nothing narrows.
   */
  readonly authority: ParallelWaggleGroupAuthority | null
  readonly status: ParallelWaggleGroupLifecycle
  readonly createdAt: number
  readonly updatedAt: number
}

export interface ParallelWaggleMemberRecord {
  readonly id: ParallelWaggleMemberId
  readonly groupId: ParallelWaggleGroupId
  /** Null while the member is planned and its Session is not launched yet. */
  readonly sessionId: SessionId | null
  /** Names the command that made the member; a replay of the command finds its members by it. */
  readonly commandKey: string
  readonly role: ParallelWaggleMemberRole
  readonly model: SupportedModelId
  readonly thinkingLevel: ThinkingLevel
  readonly index: number
  readonly workspace: ParallelWaggleMemberWorkspace
  readonly fusion: {
    readonly mode: ParallelWaggleFusionMode
    readonly sourceMemberIds: readonly ParallelWaggleMemberId[]
  } | null
  /** Which prompt variant (`A`, `B`, …) this Attempt ran, or null/undefined for a single prompt. */
  readonly variantLabel?: string | null
  /** What a planned member's Session is launched with; a Fusion's is built from its Attempts. */
  readonly launchPrompt: string | null
  readonly launchAttachmentIds: readonly string[]
  /** The last state the Host saw, which the Host recomputes from the Session. */
  readonly state: ParallelWaggleMemberState
  readonly membership: ParallelWaggleMembership
  readonly createdAt: number
  readonly updatedAt: number
}

export interface ParallelWaggleGroupRepositoryShape {
  readonly findGroupByKey: (
    idempotencyKey: string,
  ) => Effect.Effect<ParallelWaggleGroupRecord | null>
  readonly getGroup: (id: ParallelWaggleGroupId) => Effect.Effect<ParallelWaggleGroupRecord | null>
  /** Every active group, newest first. */
  readonly listActiveGroups: () => Effect.Effect<readonly ParallelWaggleGroupRecord[]>
  /**
   * The group and its first members, in one transaction. False when a member's Session already
   * holds a member row (of any group, in any membership): nothing is written then, as a Session
   * belongs to at most one group.
   */
  readonly insertGroup: (
    group: ParallelWaggleGroupRecord,
    members: readonly ParallelWaggleMemberRecord[],
  ) => Effect.Effect<boolean>
  readonly insertMembers: (members: readonly ParallelWaggleMemberRecord[]) => Effect.Effect<void>
  /** Every member of the group, whatever its membership, by role, index and creation. */
  readonly listMembers: (
    groupId: ParallelWaggleGroupId,
  ) => Effect.Effect<readonly ParallelWaggleMemberRecord[]>
  readonly findMembersByCommandKey: (
    groupId: ParallelWaggleGroupId,
    commandKey: string,
  ) => Effect.Effect<readonly ParallelWaggleMemberRecord[]>
  readonly findMemberBySession: (
    sessionId: SessionId,
  ) => Effect.Effect<ParallelWaggleMemberRecord | null>
  /** Every Session a member row holds, whatever its membership or its group's status. */
  readonly listHeldSessionIds: () => Effect.Effect<readonly SessionId[]>
  /** Planned members of active groups: their Session was never launched. */
  readonly listUnlaunchedMembers: () => Effect.Effect<readonly ParallelWaggleMemberRecord[]>
  readonly setMemberSession: (
    memberId: ParallelWaggleMemberId,
    sessionId: SessionId,
  ) => Effect.Effect<void>
  readonly setMemberState: (
    memberId: ParallelWaggleMemberId,
    state: ParallelWaggleMemberState,
  ) => Effect.Effect<void>
  readonly setMembership: (
    memberIds: readonly ParallelWaggleMemberId[],
    membership: ParallelWaggleMembership,
  ) => Effect.Effect<void>
  readonly setGroupStatus: (
    groupId: ParallelWaggleGroupId,
    status: ParallelWaggleGroupLifecycle,
  ) => Effect.Effect<void>
  /** Holds the group's Sessions to a narrower ceiling and authority from now on. */
  readonly setGroupHold: (
    groupId: ParallelWaggleGroupId,
    hold: {
      readonly authorizationCeiling: AgentAuthorizationMode | null
      readonly authority: ParallelWaggleGroupAuthority | null
    },
  ) => Effect.Effect<void>
  /** Removes a group and its members, as if it was never made (an ask whose every send failed). */
  readonly deleteGroup: (groupId: ParallelWaggleGroupId) => Effect.Effect<void>
  readonly setGroupTitle: (groupId: ParallelWaggleGroupId, title: string) => Effect.Effect<void>
  readonly setPromptAttachmentIds: (
    groupId: ParallelWaggleGroupId,
    attachmentIds: readonly string[],
  ) => Effect.Effect<void>
  readonly setAutoFusionState: (
    groupId: ParallelWaggleGroupId,
    state: ParallelWaggleAutoFusionState,
  ) => Effect.Effect<void>
  /**
   * Moves `waiting` to `started`; true for the one caller that moved it. A reload or a second
   * refresh finds it started, so an automatic Fusion never launches twice.
   */
  readonly claimAutoFusion: (
    groupId: ParallelWaggleGroupId,
    claimedAt: number,
  ) => Effect.Effect<boolean>
  /**
   * Releases claims that never planned a Fusion (`started`, no member), back to `waiting`; the
   * number released. When `groupId` is given, only that group's unrecorded claim is released.
   * A claim that has a member is kept whatever became of that member.
   */
  readonly releaseUnrecordedAutoFusionClaims: (
    groupId?: ParallelWaggleGroupId,
  ) => Effect.Effect<number>
  /** Plans the automatic Fusion's member and records it on the claim, in one transaction. */
  readonly insertAutoFusionMember: (member: ParallelWaggleMemberRecord) => Effect.Effect<void>
}

export class ParallelWaggleGroupRepository extends Context.Service<
  ParallelWaggleGroupRepository,
  ParallelWaggleGroupRepositoryShape
>()('@openwaggle/ParallelWaggleGroupRepository') {}
