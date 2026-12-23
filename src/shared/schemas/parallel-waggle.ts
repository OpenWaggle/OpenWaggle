/**
 * The runtime schemas of Parallel Waggle (ADR 0100, docs/specs/parallel-waggle.md): a Lineup, the
 * page-wide defaults, the group and member summaries the Session Host publishes, the commands the
 * window sends and what they answer. `@shared/types/parallel-waggle` infers its types from these.
 *
 * A **Lineup** only fills models in; where Attempts run and whether a Fusion starts automatically
 * are page-wide defaults, which one message may override.
 */
import {
  MAX_ATTEMPTS_PER_GROUP,
  MAX_ATTEMPTS_PER_MODEL,
  MAX_LINEUP_NAME_LENGTH,
  MAX_MEMBERS_PER_GROUP,
  MAX_PROMPT_VARIANTS,
  MIN_ATTEMPTS_PER_MODEL,
  PARALLEL_WAGGLE_FUSION_MODES,
  PARALLEL_WAGGLE_GROUP_STATUSES,
  PARALLEL_WAGGLE_MEMBER_STATES,
  PARALLEL_WAGGLE_MEMBER_WORKSPACES,
  PARALLEL_WAGGLE_COMMIT_MAX_LENGTH,
  PARALLEL_WAGGLE_PROMPT_EXCERPT_MAX_LENGTH,
  PARALLEL_WAGGLE_REF_MAX_LENGTH,
  PARALLEL_WAGGLE_REPLY_EXCERPT_MAX_LENGTH,
  PARALLEL_WAGGLE_VARIANT_LABEL_MAX_LENGTH,
  PARALLEL_WAGGLE_WORKSPACE_MODES,
} from '@shared/constants/parallel-waggle'
import { Schema, SchemaCheck } from '@shared/schema'
import {
  LineupId,
  ParallelWaggleGroupId,
  ParallelWaggleMemberId,
  sessionIdSchema,
  SupportedModelId,
} from '@shared/types/brand'
import { parseModelRef } from '@shared/types/llm'
import { THINKING_LEVELS } from '@shared/types/settings'
import {
  sessionInputIdSchema,
  sessionInputPathSchema,
  sessionInputTextSchema,
} from './session-input'

// ── Scalars ────────────────────────────────────────────────────────────────────────────────────

export const thinkingLevelSchema = Schema.Literals(THINKING_LEVELS)
export const parallelWaggleWorkspaceModeSchema = Schema.Literals(PARALLEL_WAGGLE_WORKSPACE_MODES)
export const parallelWaggleMemberStateSchema = Schema.Literals(PARALLEL_WAGGLE_MEMBER_STATES)
export const parallelWaggleMemberWorkspaceSchema = Schema.Literals(
  PARALLEL_WAGGLE_MEMBER_WORKSPACES,
)
export const parallelWaggleGroupStatusSchema = Schema.Literals(PARALLEL_WAGGLE_GROUP_STATUSES)
export const parallelWaggleFusionModeSchema = Schema.Literals(PARALLEL_WAGGLE_FUSION_MODES)

/** A canonical `provider/model` reference, branded. Whether it is in the catalog is the Host's. */
export const parallelWaggleModelSchema = sessionInputIdSchema.pipe(
  Schema.check(
    Schema.makeFilter(
      (model) => parseModelRef(model) !== null || 'Model must be a canonical provider/model id.',
    ),
  ),
  Schema.fromBrand('SupportedModelId', SupportedModelId),
)

export const nonNegativeIntSchema = Schema.Number.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.greaterThanOrEqualTo(0)),
)
const timestampSchema = Schema.Number.pipe(
  Schema.check(SchemaCheck.finite()),
  Schema.check(SchemaCheck.greaterThanOrEqualTo(0)),
)

export function boundedText(maxLength: number) {
  return Schema.String.pipe(Schema.check(SchemaCheck.maxLength(maxLength)))
}

export const lineupIdSchema = sessionInputIdSchema.pipe(Schema.fromBrand('LineupId', LineupId))
export const parallelWaggleGroupIdSchema = sessionInputIdSchema.pipe(
  Schema.fromBrand('ParallelWaggleGroupId', ParallelWaggleGroupId),
)
export const parallelWaggleMemberIdSchema = sessionInputIdSchema.pipe(
  Schema.fromBrand('ParallelWaggleMemberId', ParallelWaggleMemberId),
)

export function hasText(value: string) {
  return value.trim().length > 0
}

/** A short label for one prompt variant in a Parallel Waggle (e.g. `A`, `B`). */
export const parallelWaggleVariantLabelSchema = boundedText(
  PARALLEL_WAGGLE_VARIANT_LABEL_MAX_LENGTH,
).pipe(
  Schema.check(Schema.makeFilter((label) => hasText(label) || 'Variant label must not be blank.')),
)

/** One prompt variant as shown on the Overview: its label (`A`, `B`, …) and full prompt text. */
const parallelWaggleGroupVariantSchema = Schema.Struct({
  label: parallelWaggleVariantLabelSchema,
  promptText: sessionInputTextSchema,
})

// ── Lineup ─────────────────────────────────────────────────────────────────────────────────────

/** One model of a Lineup, or of a Parallel Waggle in the composer: how many Attempts it gets. */
export const lineupModelSchema = Schema.Struct({
  model: parallelWaggleModelSchema,
  thinkingLevel: thinkingLevelSchema,
  attempts: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.between(MIN_ATTEMPTS_PER_MODEL, MAX_ATTEMPTS_PER_MODEL)),
  ),
})

function totalAttempts(models: readonly { readonly attempts: number }[]) {
  return models.reduce((total, entry) => total + entry.attempts, 0)
}

/** A Lineup's models: at least one, and no more Attempts in all than a group may hold. */
export const lineupModelsSchema = Schema.Array(lineupModelSchema).pipe(
  Schema.check(SchemaCheck.minItems(1)),
  Schema.check(SchemaCheck.maxItems(MAX_ATTEMPTS_PER_GROUP)),
  Schema.check(
    Schema.makeFilter(
      (models) =>
        totalAttempts(models) <= MAX_ATTEMPTS_PER_GROUP ||
        `A Parallel Waggle runs at most ${String(MAX_ATTEMPTS_PER_GROUP)} Attempts.`,
    ),
  ),
)

const lineupNameSchema = boundedText(MAX_LINEUP_NAME_LENGTH).pipe(
  Schema.check(Schema.makeFilter((name) => hasText(name) || 'Lineup name must not be blank.')),
)

/** What the window sends to save a Lineup: no `id` makes a new one, the Host names it. */
export const lineupInputSchema = Schema.Struct({
  id: Schema.optionalKey(lineupIdSchema),
  name: lineupNameSchema,
  models: lineupModelsSchema,
})

/** A saved Lineup. The Host stamps `createdAt` and `updatedAt`. */
export const lineupSchema = Schema.Struct({
  id: lineupIdSchema,
  name: lineupNameSchema,
  models: lineupModelsSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
})

// ── Defaults ───────────────────────────────────────────────────────────────────────────────────

/**
 * Whether a Fusion starts by itself when every Attempt is done, and on which model. A message may
 * override all three; `fusionModel` is null until the person picks one.
 */
export const parallelWaggleFusionFieldsSchema = Schema.Struct({
  autoFuse: Schema.Boolean,
  fusionModel: Schema.NullOr(parallelWaggleModelSchema),
  fusionThinkingLevel: thinkingLevelSchema,
})

type FusionFields = typeof parallelWaggleFusionFieldsSchema.Type

function fusionModelIsSet(fields: Pick<FusionFields, 'autoFuse' | 'fusionModel'>) {
  return !fields.autoFuse || fields.fusionModel !== null
    ? true
    : 'Automatic Fusion needs a Fusion model.'
}

/** The auto-fuse settings of one message, or of a group. */
export const parallelWaggleFusionSettingsSchema = parallelWaggleFusionFieldsSchema.pipe(
  Schema.check(Schema.makeFilter(fusionModelIsSet)),
)

/** The Waggle Mode page's "Running and fusing" settings, which apply to every Parallel Waggle. */
export const parallelWaggleDefaultsSchema = Schema.Struct({
  workspace: parallelWaggleWorkspaceModeSchema,
  ...parallelWaggleFusionFieldsSchema.fields,
}).pipe(Schema.check(Schema.makeFilter(fusionModelIsSet)))

// ── Group and member summaries ─────────────────────────────────────────────────────────────────

export const parallelWaggleDiffStatsSchema = Schema.Struct({
  additions: nonNegativeIntSchema,
  deletions: nonNegativeIntSchema,
  files: nonNegativeIntSchema,
})

const memberFields = {
  id: parallelWaggleMemberIdSchema,
  groupId: parallelWaggleGroupIdSchema,
  sessionId: sessionIdSchema,
  /** The Session's own title, for the sidebar and the member switcher. */
  title: boundedText(PARALLEL_WAGGLE_PROMPT_EXCERPT_MAX_LENGTH),
  model: parallelWaggleModelSchema,
  thinkingLevel: thinkingLevelSchema,
  /** The member's place among those of its role, from 0, in the order the Host made them. */
  index: nonNegativeIntSchema,
  state: parallelWaggleMemberStateSchema,
  workspace: parallelWaggleMemberWorkspaceSchema,
  /** Lines and files changed against the group's base; null when not measurable (no Git, Chat, shared folder). */
  diff: Schema.NullOr(parallelWaggleDiffStatsSchema),
  /** When the member's first Run started; null while it is still preparing. */
  startedAt: Schema.NullOr(timestampSchema),
  /** How long its Runs took; null until the member settled. Use `startedAt` for a live timer. */
  durationMs: Schema.NullOr(nonNegativeIntSchema),
  /** What the member's Runs cost in US dollars; null when the model's price is unknown. */
  costUsd: Schema.NullOr(
    Schema.Number.pipe(Schema.check(SchemaCheck.finite()), Schema.check(SchemaCheck.nonNegative())),
  ),
  /** The start of the member's latest reply, cut to `PARALLEL_WAGGLE_REPLY_EXCERPT_MAX_LENGTH`. */
  replyExcerpt: Schema.NullOr(boundedText(PARALLEL_WAGGLE_REPLY_EXCERPT_MAX_LENGTH)),
} as const

export const parallelWaggleAttemptMemberSchema = Schema.Struct({
  ...memberFields,
  role: Schema.Literal('attempt'),
  /** Which prompt variant (`A`, `B`, …) this Attempt ran, when the group has prompt variants. */
  variantLabel: Schema.optionalKey(parallelWaggleVariantLabelSchema),
})

export const parallelWaggleFusionMemberSchema = Schema.Struct({
  ...memberFields,
  role: Schema.Literal('fusion'),
  /** How this Fusion builds its answer, and the members it was made from. */
  fusion: Schema.Struct({
    mode: parallelWaggleFusionModeSchema,
    sourceMemberIds: Schema.Array(parallelWaggleMemberIdSchema).pipe(
      Schema.check(SchemaCheck.maxItems(MAX_MEMBERS_PER_GROUP)),
    ),
  }),
})

export const parallelWaggleMemberSchema = Schema.Union([
  parallelWaggleAttemptMemberSchema,
  parallelWaggleFusionMemberSchema,
])

/**
 * One group as the Host publishes it. `members` holds the group's active members, Fusions first
 * (newest first) and then Attempts by `index`; archived and detached members are gone from it. A
 * group with fewer than two active members is no longer a group (`removed`).
 */
export const parallelWaggleGroupSummarySchema = Schema.Struct({
  id: parallelWaggleGroupIdSchema,
  title: boundedText(PARALLEL_WAGGLE_PROMPT_EXCERPT_MAX_LENGTH),
  /** The prompt every Attempt got, cut to `PARALLEL_WAGGLE_PROMPT_EXCERPT_MAX_LENGTH`. */
  promptExcerpt: boundedText(PARALLEL_WAGGLE_PROMPT_EXCERPT_MAX_LENGTH),
  /** Full prompt text for the expandable Overview caption (falls back to `promptExcerpt`). */
  promptText: Schema.optionalKey(sessionInputTextSchema),
  /** Prompt variants when the group ran A/B prompts; each carries its label and full prompt text. */
  variants: Schema.optionalKey(
    Schema.Array(parallelWaggleGroupVariantSchema).pipe(
      Schema.check(SchemaCheck.maxItems(MAX_PROMPT_VARIANTS)),
    ),
  ),
  /** The project folder; null for a group of Chats. */
  projectPath: Schema.NullOr(sessionInputPathSchema),
  /** The branch the Attempts started from; null when detached, or outside Git. */
  baseRef: Schema.NullOr(boundedText(PARALLEL_WAGGLE_REF_MAX_LENGTH)),
  /** The commit they started from; null outside Git. */
  baseCommit: Schema.NullOr(boundedText(PARALLEL_WAGGLE_COMMIT_MAX_LENGTH)),
  workspace: parallelWaggleWorkspaceModeSchema,
  ...parallelWaggleFusionFieldsSchema.fields,
  status: parallelWaggleGroupStatusSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  members: Schema.Array(parallelWaggleMemberSchema).pipe(
    Schema.check(SchemaCheck.maxItems(MAX_MEMBERS_PER_GROUP)),
  ),
})

/** Why a group stopped being one: it was archived, it fell to one member, or its Sessions were deleted. */
export const parallelWaggleGroupRemovalReasonSchema = Schema.Literals([
  'archived',
  'dissolved',
  'deleted',
])

/** What the Host publishes when a group changes (`parallel-waggle-group-changed`). */
export const parallelWaggleGroupEventSchema = Schema.Union([
  Schema.Struct({ type: Schema.Literal('upserted'), group: parallelWaggleGroupSummarySchema }),
  Schema.Struct({
    type: Schema.Literal('removed'),
    groupId: parallelWaggleGroupIdSchema,
    reason: parallelWaggleGroupRemovalReasonSchema,
  }),
])
