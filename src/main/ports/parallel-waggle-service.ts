/**
 * ParallelWaggleService port: the Host-owned group of peer root Sessions (ADR 0100). It reads the
 * groups and runs the commands on them. A command the person can fix is answered as a `refused`
 * outcome, never as a failure; only a bug or a broken disk fails.
 */
import type { ParallelWaggleGroupId } from '@shared/types/brand'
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

/** A group as `wait` and `read` see it: its summary, and whether anything in it still runs. */
export interface ParallelWaggleInspection {
  readonly group: ParallelWaggleGroupSummary
  /** No member is preparing or running, none is still to launch, and no automatic Fusion is due. */
  readonly settled: boolean
}

export interface ParallelWaggleServiceShape {
  /** Every active group, newest first. */
  readonly listGroups: () => Effect.Effect<readonly ParallelWaggleGroupSummary[]>
  readonly getGroup: (
    groupId: ParallelWaggleGroupId,
  ) => Effect.Effect<ParallelWaggleGroupSummary | null>
  readonly createGroup: (
    command: CreateParallelWaggleGroupCommand,
  ) => Effect.Effect<ParallelWaggleOutcome>
  /** The group's summary and whether it settled, from a read that writes and publishes nothing. */
  readonly inspectGroup: (
    groupId: ParallelWaggleGroupId,
  ) => Effect.Effect<ParallelWaggleInspection | null>
  /** Each member's latest reply, longer than the card's excerpt (`read` and `wait`). */
  readonly readReplies: (
    group: ParallelWaggleGroupSummary,
  ) => Effect.Effect<readonly ParallelWaggleMemberReply[]>
  /** Ask other models: a group that starts from an existing Session (v1.1). */
  readonly askOtherModels: (command: AskOtherModelsCommand) => Effect.Effect<ParallelWaggleOutcome>
  readonly addAttempt: (
    command: AddParallelWaggleAttemptCommand,
  ) => Effect.Effect<ParallelWaggleOutcome>
  readonly startFusion: (
    command: StartParallelWaggleFusionCommand,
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
