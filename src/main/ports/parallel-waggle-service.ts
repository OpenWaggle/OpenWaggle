/**
 * ParallelWaggleService port: the Host-owned group of peer root Sessions (ADR 0100). It reads the
 * groups and runs the commands on them. A command the person can fix is answered as a `refused`
 * outcome, never as a failure; only a bug or a broken disk fails.
 */
import type { AgentAuthorizationMode } from '@shared/types/agent-authorization'
import type { ParallelWaggleGroupId, SessionId } from '@shared/types/brand'
import type {
  AddParallelWaggleAttemptCommand,
  ArchiveParallelWaggleGroupCommand,
  AskOtherModelsCommand,
  CreateParallelWaggleGroupCommand,
  DetachParallelWaggleMemberCommand,
  KeepParallelWaggleMemberCommand,
  ParallelWaggleGroupSummary,
  ParallelWaggleKeepOutcome,
  ParallelWaggleOutcome,
  RenameParallelWaggleGroupCommand,
  RetryParallelWaggleAttemptCommand,
  StartParallelWaggleFusionCommand,
} from '@shared/types/parallel-waggle'
import type { ParallelWaggleMemberReply } from '@shared/types/parallel-waggle-operations'
import { Context, type Effect } from 'effect'
import type { ParallelWaggleGroupAuthority } from './parallel-waggle-group-repository'

/** A group as `wait` and `read` see it: its summary, and whether anything in it still runs. */
export interface ParallelWaggleInspection {
  readonly group: ParallelWaggleGroupSummary
  /** No member is preparing or running, none is still to launch, and no automatic Fusion is due. */
  readonly settled: boolean
}

/**
 * What a command that starts or messages Sessions knows of the caller it runs for. The window's
 * commands carry none: the person is held to nothing. The operations of other callers (ADR 0106)
 * carry the caller's Authorization ceiling, capabilities and scope, which the group then holds its
 * Sessions to.
 */
export interface ParallelWaggleCommandCaller {
  readonly authorizationCeiling?: AgentAuthorizationMode
  /** The capabilities and scope the caller's own `hive launch` would hand a Session it makes. */
  readonly authority?: ParallelWaggleGroupAuthority
}

export interface ParallelWaggleServiceShape {
  /** Every active group, newest first. */
  readonly listGroups: () => Effect.Effect<readonly ParallelWaggleGroupSummary[]>
  /**
   * The Sessions a member row holds, in any group and any membership (Ask other models is refused
   * for each: `refuseAskSource`).
   */
  readonly listHeldSessions: () => Effect.Effect<readonly SessionId[]>
  readonly getGroup: (
    groupId: ParallelWaggleGroupId,
  ) => Effect.Effect<ParallelWaggleGroupSummary | null>
  readonly createGroup: (
    command: CreateParallelWaggleGroupCommand,
    caller?: ParallelWaggleCommandCaller,
  ) => Effect.Effect<ParallelWaggleOutcome>
  /** The group's summary and whether it settled, from a read that writes and publishes nothing. */
  readonly inspectGroup: (
    groupId: ParallelWaggleGroupId,
  ) => Effect.Effect<ParallelWaggleInspection | null>
  /** Each member's latest reply, longer than the card's excerpt (`read` and `wait`). */
  readonly readReplies: (
    group: ParallelWaggleGroupSummary,
  ) => Effect.Effect<readonly ParallelWaggleMemberReply[]>
  /**
   * The active group an earlier command with this key made, without running anything. The
   * operations check the caller reaches it before they replay the command.
   */
  readonly groupForKey: (idempotencyKey: string) => Effect.Effect<ParallelWaggleGroupSummary | null>
  /** Ask other models: a group that starts from an existing Session (v1.1). */
  readonly askOtherModels: (
    command: AskOtherModelsCommand,
    caller?: ParallelWaggleCommandCaller,
  ) => Effect.Effect<ParallelWaggleOutcome>
  readonly addAttempt: (
    command: AddParallelWaggleAttemptCommand,
  ) => Effect.Effect<ParallelWaggleOutcome>
  readonly startFusion: (
    command: StartParallelWaggleFusionCommand,
    caller?: ParallelWaggleCommandCaller,
  ) => Effect.Effect<ParallelWaggleOutcome>
  readonly keep: (
    command: KeepParallelWaggleMemberCommand,
  ) => Effect.Effect<ParallelWaggleKeepOutcome>
  readonly archiveGroup: (
    command: ArchiveParallelWaggleGroupCommand,
  ) => Effect.Effect<ParallelWaggleOutcome>
  readonly detachMember: (
    command: DetachParallelWaggleMemberCommand,
  ) => Effect.Effect<ParallelWaggleOutcome>
  /** Sends the prompt again to an Attempt whose first Run failed before it was sent. */
  readonly retryAttempt: (
    command: RetryParallelWaggleAttemptCommand,
    caller?: ParallelWaggleCommandCaller,
  ) => Effect.Effect<ParallelWaggleOutcome>
  /** Renames an active group. */
  readonly renameGroup: (
    command: RenameParallelWaggleGroupCommand,
  ) => Effect.Effect<ParallelWaggleOutcome>
}

export class ParallelWaggleService extends Context.Service<
  ParallelWaggleService,
  ParallelWaggleServiceShape
>()('@openwaggle/ParallelWaggleService') {}
