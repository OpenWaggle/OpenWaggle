/**
 * The commands the window sends to the Parallel Waggle group in the Session Host (ADR 0100) and
 * what they answer. The group and its summaries are in `./parallel-waggle`.
 */
import { ATTACHMENT } from '@shared/constants/resource-limits'
import {
  MAX_ATTEMPTS_PER_GROUP,
  MAX_MEMBERS_PER_GROUP,
  MAX_PROMPT_VARIANTS,
  MIN_ATTEMPTS_PER_GROUP,
  PARALLEL_WAGGLE_REFUSAL_CODES,
} from '@shared/constants/parallel-waggle'
import { Schema, SchemaCheck } from '@shared/schema'
import { sessionIdSchema } from '@shared/types/brand'
import {
  hasText,
  lineupModelSchema,
  lineupModelsSchema,
  nonNegativeIntSchema,
  parallelWaggleFusionSettingsSchema,
  parallelWaggleGroupIdSchema,
  parallelWaggleGroupSummarySchema,
  parallelWaggleMemberIdSchema,
  parallelWaggleModelSchema,
  parallelWaggleVariantLabelSchema,
  parallelWaggleWorkspaceModeSchema,
  thinkingLevelSchema,
} from './parallel-waggle'
import {
  sessionInputIdSchema,
  sessionInputPathSchema,
  sessionInputTextSchema,
} from './session-input'
import { sessionTitleSchema } from './session-title'
import { preparedAttachmentSchema } from './validation'

const parallelWaggleRefusalCodeSchema = Schema.Literals(PARALLEL_WAGGLE_REFUSAL_CODES)

// ── Commands ───────────────────────────────────────────────────────────────────────────────────

/**
 * Names one attempt at a command that creates Sessions, so a replay after a lost answer returns
 * the first outcome instead of creating the Sessions twice.
 */
const idempotencyKeySchema = sessionInputIdSchema

/** The message every Attempt gets: the text and the prepared attachments, as the composer sends them. */
export const parallelWaggleCreatePromptSchema = Schema.Struct({
  text: sessionInputTextSchema,
  attachments: Schema.Array(preparedAttachmentSchema).pipe(
    Schema.check(SchemaCheck.maxItems(ATTACHMENT.MAX_COUNT)),
  ),
}).pipe(
  Schema.check(
    Schema.makeFilter(
      (prompt) =>
        hasText(prompt.text) || prompt.attachments.length > 0 || 'Write a message or add a file.',
    ),
  ),
)

/** One prompt variant sent when creating a Parallel Waggle with A/B prompts. */
export const parallelWaggleCreateVariantSchema = Schema.Struct({
  label: parallelWaggleVariantLabelSchema,
  prompt: parallelWaggleCreatePromptSchema,
  models: lineupModelsSchema,
})

function totalVariantAttempts(command: {
  readonly models: readonly { readonly attempts: number }[]
  readonly variants?: readonly { readonly models: readonly { readonly attempts: number }[] }[]
}) {
  const lists = command.variants
    ? command.variants.map((variant) => variant.models)
    : [command.models]
  return lists.reduce(
    (sum, list) => sum + list.reduce((inner, entry) => inner + entry.attempts, 0),
    0,
  )
}

/** Sends one message (or A/B prompt variants) to several models: creates the group and its Attempts. */
export const createParallelWaggleGroupCommandSchema = Schema.Struct({
  idempotencyKey: idempotencyKeySchema,
  /** The project folder; null makes every Attempt a Chat. */
  projectPath: Schema.NullOr(sessionInputPathSchema.pipe(Schema.check(SchemaCheck.minLength(1)))),
  prompt: parallelWaggleCreatePromptSchema,
  models: lineupModelsSchema,
  /** Optional A/B prompt variants; when set, each variant runs its own prompt on its models. */
  variants: Schema.optionalKey(
    Schema.Array(parallelWaggleCreateVariantSchema).pipe(
      Schema.check(SchemaCheck.minItems(1)),
      Schema.check(SchemaCheck.maxItems(MAX_PROMPT_VARIANTS)),
      Schema.check(
        Schema.makeFilter(
          (variants) =>
            new Set(variants.map((variant) => variant.label)).size === variants.length ||
            'Each prompt variant must have a unique label.',
        ),
      ),
    ),
  ),
  /** Overrides the default for where Attempts run, for this message. */
  workspace: Schema.optionalKey(parallelWaggleWorkspaceModeSchema),
  /** Overrides the default auto-fuse settings, for this message. */
  fusion: Schema.optionalKey(parallelWaggleFusionSettingsSchema),
  title: Schema.optionalKey(sessionTitleSchema),
}).pipe(
  Schema.check(
    Schema.makeFilter((command) => {
      const total = totalVariantAttempts(command)
      if (total < MIN_ATTEMPTS_PER_GROUP) {
        return `A Parallel Waggle needs at least ${String(MIN_ATTEMPTS_PER_GROUP)} Attempts.`
      }
      if (total > MAX_ATTEMPTS_PER_GROUP) {
        return `A Parallel Waggle runs at most ${String(MAX_ATTEMPTS_PER_GROUP)} Attempts.`
      }
      return true
    }),
  ),
)

/** Adds Attempts of one more model to a group, with the group's (or named variant's) prompt. */
export const addParallelWaggleAttemptCommandSchema = Schema.Struct({
  idempotencyKey: idempotencyKeySchema,
  groupId: parallelWaggleGroupIdSchema,
  selection: lineupModelSchema,
  /** Prompt variant to copy (`A`, `B`, …) when adding a model to a multi-variant group. */
  variantLabel: Schema.optionalKey(parallelWaggleVariantLabelSchema),
})

/**
 * Ask other models (v1.1): starts a group from an existing Session. The Session joins as an
 * Attempt; each of `models` forks it just before a message of the person and gets the message
 * again. Callers other than the window reach it through `parallel-waggle-v1`'s `run`.
 */
export const askOtherModelsCommandSchema = Schema.Struct({
  idempotencyKey: idempotencyKeySchema,
  sessionId: sessionIdSchema,
  /** The user message to ask about; the Session's latest one when left out. */
  messageNodeId: Schema.optionalKey(sessionInputIdSchema),
  models: lineupModelsSchema,
  fusion: Schema.optionalKey(parallelWaggleFusionSettingsSchema),
  title: Schema.optionalKey(sessionTitleSchema),
})

/** Renames an active Parallel Waggle group on the Session Host. */
export const renameParallelWaggleGroupCommandSchema = Schema.Struct({
  groupId: parallelWaggleGroupIdSchema,
  title: sessionTitleSchema,
})

/** Starts a Fusion over the selected members; it opens as an ordinary root Session. */
export const startParallelWaggleFusionCommandSchema = Schema.Struct({
  idempotencyKey: idempotencyKeySchema,
  groupId: parallelWaggleGroupIdSchema,
  memberIds: Schema.Array(parallelWaggleMemberIdSchema).pipe(
    Schema.check(SchemaCheck.minItems(MIN_ATTEMPTS_PER_GROUP)),
    Schema.check(SchemaCheck.maxItems(MAX_MEMBERS_PER_GROUP)),
    Schema.check(
      Schema.makeFilter((ids) => new Set(ids).size === ids.length || 'Select each member once.'),
    ),
  ),
  model: parallelWaggleModelSchema,
  thinkingLevel: thinkingLevelSchema,
})

/** Promotes one member to an ordinary Session and archives every other active member. */
export const keepParallelWaggleMemberCommandSchema = Schema.Struct({
  groupId: parallelWaggleGroupIdSchema,
  memberId: parallelWaggleMemberIdSchema,
  /** Also snapshot and remove the other members' worktrees that have changes. */
  removeOtherWorktrees: Schema.Boolean,
})

export const archiveParallelWaggleGroupCommandSchema = Schema.Struct({
  groupId: parallelWaggleGroupIdSchema,
})

/** Takes one member out of the group; its Session stays, as an ordinary one. */
export const detachParallelWaggleMemberCommandSchema = Schema.Struct({
  groupId: parallelWaggleGroupIdSchema,
  memberId: parallelWaggleMemberIdSchema,
})

/**
 * Starts an Attempt again whose first Run failed before its prompt was sent, as Retry does on a new
 * worktree's launch card. It names the Session, which is what that card knows.
 */
export const retryParallelWaggleAttemptCommandSchema = Schema.Struct({
  sessionId: sessionIdSchema,
})

// ── Outcomes ───────────────────────────────────────────────────────────────────────────────────

export const parallelWaggleRefusedOutcomeSchema = Schema.Struct({
  status: Schema.Literal('refused'),
  code: parallelWaggleRefusalCodeSchema,
  /** A sentence for the person. */
  message: Schema.String.pipe(Schema.check(SchemaCheck.minLength(1))),
})

/**
 * A group command that took effect. `group` is the group afterwards, or null when it no longer
 * exists (archived, or down to one member). `createdMemberIds` names the members the command made.
 */
export const parallelWaggleAppliedOutcomeSchema = Schema.Struct({
  status: Schema.Literal('applied'),
  group: Schema.NullOr(parallelWaggleGroupSummarySchema),
  createdMemberIds: Schema.Array(parallelWaggleMemberIdSchema),
})

export const parallelWaggleOutcomeSchema = Schema.Union([
  parallelWaggleAppliedOutcomeSchema,
  parallelWaggleRefusedOutcomeSchema,
])

/** Keep's outcome: the Session that stayed, and what happened to the other members' worktrees. */
export const parallelWaggleKeepAppliedOutcomeSchema = Schema.Struct({
  status: Schema.Literal('applied'),
  keptSessionId: sessionIdSchema,
  worktrees: Schema.Struct({
    /** Removed: they had no changes, or the person asked to remove them after a snapshot. */
    removed: nonNegativeIntSchema,
    /** Left in place: they have changes the person did not ask to remove, or removal was refused. */
    kept: nonNegativeIntSchema,
    /** One sentence per kept worktree saying why it stayed, in the order they were settled. */
    keptReasons: Schema.Array(Schema.String),
  }),
})

export const parallelWaggleKeepOutcomeSchema = Schema.Union([
  parallelWaggleKeepAppliedOutcomeSchema,
  parallelWaggleRefusedOutcomeSchema,
])
