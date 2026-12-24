import type { SchemaType } from '@shared/schema'
import type { LineupId } from './brand'
import type {
  lineupInputSchema,
  lineupModelSchema,
  lineupSchema,
  parallelWaggleAttemptMemberSchema,
  parallelWaggleDefaultsSchema,
  parallelWaggleDiffStatsSchema,
  parallelWaggleFusionMemberSchema,
  parallelWaggleGroupEventSchema,
  parallelWaggleGroupRemovalReasonSchema,
  parallelWaggleGroupSummarySchema,
  parallelWaggleMemberSchema,
} from '@shared/schemas/parallel-waggle'
import type {
  addParallelWaggleAttemptCommandSchema,
  archiveParallelWaggleGroupCommandSchema,
  askOtherModelsCommandSchema,
  createParallelWaggleGroupCommandSchema,
  detachParallelWaggleMemberCommandSchema,
  keepParallelWaggleMemberCommandSchema,
  parallelWaggleCreateVariantSchema,
  parallelWaggleKeepOutcomeSchema,
  parallelWaggleOutcomeSchema,
  parallelWaggleRefusedOutcomeSchema,
  renameParallelWaggleGroupCommandSchema,
  retryParallelWaggleAttemptCommandSchema,
  startParallelWaggleFusionCommandSchema,
} from '@shared/schemas/parallel-waggle-commands'
import type {
  PARALLEL_WAGGLE_FUSION_MODES,
  PARALLEL_WAGGLE_GROUP_STATUSES,
  PARALLEL_WAGGLE_MEMBER_STATES,
  PARALLEL_WAGGLE_MEMBER_WORKSPACES,
  PARALLEL_WAGGLE_REFUSAL_CODES,
  PARALLEL_WAGGLE_WORKSPACE_MODES,
} from '@shared/constants/parallel-waggle'

/*
 * Parallel Waggle contracts (ADR 0100, docs/specs/parallel-waggle.md), inferred from the schemas
 * in `@shared/schemas/parallel-waggle`. The Session Host owns the group; the window shows it and
 * sends the commands below through the `parallel-waggle:*` Host UI channels.
 */

export type ParallelWaggleWorkspaceMode = (typeof PARALLEL_WAGGLE_WORKSPACE_MODES)[number]
export type ParallelWaggleMemberRole = ParallelWaggleMember['role']
export type ParallelWaggleMemberState = (typeof PARALLEL_WAGGLE_MEMBER_STATES)[number]
export type ParallelWaggleMemberWorkspace = (typeof PARALLEL_WAGGLE_MEMBER_WORKSPACES)[number]
export type ParallelWaggleGroupStatus = (typeof PARALLEL_WAGGLE_GROUP_STATUSES)[number]
export type ParallelWaggleFusionMode = (typeof PARALLEL_WAGGLE_FUSION_MODES)[number]
export type ParallelWaggleRefusalCode = (typeof PARALLEL_WAGGLE_REFUSAL_CODES)[number]

// Lineups and defaults
export type LineupModel = SchemaType<typeof lineupModelSchema>
export type Lineup = SchemaType<typeof lineupSchema>
export type LineupInput = SchemaType<typeof lineupInputSchema>
export type ParallelWaggleDefaults = SchemaType<typeof parallelWaggleDefaultsSchema>

/**
 * Which Lineup is the default (v1.1, decision 9): the person's own choice, the open project's, and
 * the Lineup a run or Ask other models resolves to there. A choice is the id stored in the file,
 * even when it names a Lineup the scope no longer lists, and `effective` is then none.
 */
export interface ParallelWaggleDefaultLineups {
  readonly effective: Lineup | null
  readonly ownId: LineupId | null
  /** Always null when no project path was asked about. */
  readonly projectId: LineupId | null
}

// Group and member summaries
export type ParallelWaggleDiffStats = SchemaType<typeof parallelWaggleDiffStatsSchema>
export type ParallelWaggleAttemptMember = SchemaType<typeof parallelWaggleAttemptMemberSchema>
export type ParallelWaggleFusionMember = SchemaType<typeof parallelWaggleFusionMemberSchema>
export type ParallelWaggleMember = SchemaType<typeof parallelWaggleMemberSchema>
export type ParallelWaggleGroupSummary = SchemaType<typeof parallelWaggleGroupSummarySchema>
export type ParallelWaggleGroupRemovalReason = SchemaType<
  typeof parallelWaggleGroupRemovalReasonSchema
>
export type ParallelWaggleGroupEvent = SchemaType<typeof parallelWaggleGroupEventSchema>

// Commands
export type ParallelWaggleCreateVariant = SchemaType<typeof parallelWaggleCreateVariantSchema>
export type CreateParallelWaggleGroupCommand = SchemaType<
  typeof createParallelWaggleGroupCommandSchema
>
export type AskOtherModelsCommand = SchemaType<typeof askOtherModelsCommandSchema>
export type AddParallelWaggleAttemptCommand = SchemaType<
  typeof addParallelWaggleAttemptCommandSchema
>
export type StartParallelWaggleFusionCommand = SchemaType<
  typeof startParallelWaggleFusionCommandSchema
>
export type KeepParallelWaggleMemberCommand = SchemaType<
  typeof keepParallelWaggleMemberCommandSchema
>
export type ArchiveParallelWaggleGroupCommand = SchemaType<
  typeof archiveParallelWaggleGroupCommandSchema
>
export type DetachParallelWaggleMemberCommand = SchemaType<
  typeof detachParallelWaggleMemberCommandSchema
>
export type RetryParallelWaggleAttemptCommand = SchemaType<
  typeof retryParallelWaggleAttemptCommandSchema
>
export type RenameParallelWaggleGroupCommand = SchemaType<
  typeof renameParallelWaggleGroupCommandSchema
>

// Outcomes
export type ParallelWaggleRefusedOutcome = SchemaType<typeof parallelWaggleRefusedOutcomeSchema>
export type ParallelWaggleOutcome = SchemaType<typeof parallelWaggleOutcomeSchema>
export type ParallelWaggleKeepOutcome = SchemaType<typeof parallelWaggleKeepOutcomeSchema>
