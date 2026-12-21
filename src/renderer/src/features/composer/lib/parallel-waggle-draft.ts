import {
  MAX_ATTEMPTS_PER_GROUP,
  MAX_ATTEMPTS_PER_MODEL,
  MIN_ATTEMPTS_PER_GROUP,
  MIN_ATTEMPTS_PER_MODEL,
} from '@shared/constants/parallel-waggle'
import type { SupportedModelId } from '@shared/types/brand'
import { generateDisplayName, parseModelRef, type ProviderInfo } from '@shared/types/llm'
import type {
  CreateParallelWaggleGroupCommand,
  Lineup,
  LineupModel,
  ParallelWaggleDefaults,
  ParallelWaggleWorkspaceMode,
} from '@shared/types/parallel-waggle'
import { DEFAULT_THINKING_LEVEL, type ThinkingLevel } from '@shared/types/settings'
import { attemptsLabel } from '@/shared/lib/attempts-label'
import {
  draftVariants,
  hasRoomInDraft,
  type ParallelWaggleDraft,
  type ParallelWaggleOverrides,
  resolvedVariantsForSend,
  syncActiveVariantModels,
  totalGroupAttempts,
} from './parallel-waggle-variants'

export type { ParallelWaggleDraft, ParallelWaggleOverrides } from './parallel-waggle-variants'

/*
 * The composer's Parallel Waggle (ADR 0100, CONTEXT.md "Lineup"): the models one message goes to,
 * which always start empty. Picking a Lineup only fills them in, and every change here affects
 * that one message, never the saved Lineup. Where Attempts run and the auto-fuse setting follow
 * the Waggle Mode page's defaults unless this message overrides them.
 */

export const EMPTY_PARALLEL_WAGGLE_DRAFT: ParallelWaggleDraft = {
  models: [],
  lineup: null,
  overrides: {},
}

export function totalAttempts(models: readonly Pick<LineupModel, 'attempts'>[]) {
  return models.reduce((total, entry) => total + entry.attempts, 0)
}

/** Medium when the model has it, else the highest level it does have. */
export function thinkingLevelFor(available: readonly ThinkingLevel[] | undefined) {
  if (!available || available.length === 0 || available.includes(DEFAULT_THINKING_LEVEL)) {
    return DEFAULT_THINKING_LEVEL
  }
  return available.at(-1) ?? DEFAULT_THINKING_LEVEL
}

/** The thinking levels the catalog lists for a model, or undefined when it is not in the catalog. */
export function modelThinkingLevels(
  providerModels: readonly ProviderInfo[],
  model: SupportedModelId,
) {
  for (const group of providerModels) {
    const found = group.models.find((candidate) => candidate.id === model)
    if (found) return found.availableThinkingLevels
  }
  return undefined
}

/** What the dock shows for a model ref: the catalog's name, else one made from the ref. */
export function modelDisplayName(providerModels: readonly ProviderInfo[], model: SupportedModelId) {
  for (const group of providerModels) {
    const found = group.models.find((candidate) => candidate.id === model)
    if (found) return found.name.trim() || found.modelId
  }
  return generateDisplayName(parseModelRef(model)?.modelId ?? model)
}

export function modelProvider(model: SupportedModelId) {
  return parseModelRef(model)?.provider ?? ''
}

/** "Opus 5.5, GPT-6.1 Sol ×2": the line of models under a Lineup's name. */
export function modelsLine(
  providerModels: readonly ProviderInfo[],
  models: readonly LineupModel[],
) {
  return models
    .map((entry) => {
      const name = modelDisplayName(providerModels, entry.model)
      return entry.attempts > 1 ? `${name} ×${String(entry.attempts)}` : name
    })
    .join(', ')
}

/** Adds one Attempt of a model: a new chip, or one more Attempt on the chip it already has. */
export function withModelAdded(
  draft: ParallelWaggleDraft,
  model: SupportedModelId,
  availableLevels: readonly ThinkingLevel[] | undefined,
) {
  if (!hasRoomInDraft(draft)) return draft
  const index = draft.models.findIndex((entry) => entry.model === model)
  if (index === -1) {
    const entry: LineupModel = {
      model,
      thinkingLevel: thinkingLevelFor(availableLevels),
      attempts: MIN_ATTEMPTS_PER_MODEL,
    }
    return syncActiveVariantModels(draft, [...draft.models, entry], draft.lineup)
  }
  return withModelPatched(draft, index, {
    attempts: Math.min(MAX_ATTEMPTS_PER_MODEL, (draft.models[index]?.attempts ?? 0) + 1),
  })
}

export function withModelPatched(
  draft: ParallelWaggleDraft,
  index: number,
  patch: Partial<LineupModel>,
) {
  const models = draft.models.map((entry, position) =>
    position === index ? { ...entry, ...patch } : entry,
  )
  return syncActiveVariantModels(draft, models, draft.lineup)
}

/** Removing the last model also forgets the Lineup they came from: nothing is left of it. */
export function withModelRemoved(draft: ParallelWaggleDraft, index: number) {
  const models = draft.models.filter((_entry, position) => position !== index)
  return syncActiveVariantModels(draft, models, models.length === 0 ? null : draft.lineup)
}

export function withLineupFilled(draft: ParallelWaggleDraft, lineup: Lineup) {
  return syncActiveVariantModels(
    draft,
    lineup.models.map((entry) => ({ ...entry })),
    { id: lineup.id, name: lineup.name, models: lineup.models },
  )
}

export function withModelsCleared(draft: ParallelWaggleDraft) {
  return syncActiveVariantModels(draft, [], null)
}

function sameModels(first: readonly LineupModel[], second: readonly LineupModel[]) {
  return (
    first.length === second.length &&
    first.every((entry, index) => {
      const other = second[index]
      return (
        other !== undefined &&
        entry.model === other.model &&
        entry.thinkingLevel === other.thinkingLevel &&
        entry.attempts === other.attempts
      )
    })
  )
}

/** The chips came from a Lineup and were changed since. */
export function lineupWasEdited(draft: ParallelWaggleDraft) {
  return draft.lineup !== null && !sameModels(draft.lineup.models, draft.models)
}

/** The Lineup a draft's chips make once saved: the same models, a new name. */
export function lineupModelsOf(draft: ParallelWaggleDraft) {
  return draft.models.map((entry) => ({ ...entry }))
}

export type ParallelSendBlock = 'too-few' | 'too-many' | 'fusion-model' | 'variant-models'

export interface ParallelWaggleSettings {
  readonly workspace: ParallelWaggleWorkspaceMode
  readonly autoFuse: boolean
  readonly fusionModel: SupportedModelId | null
  readonly fusionThinkingLevel: ThinkingLevel
}

/** The page's defaults with this message's overrides on top. */
export function effectiveSettings(
  defaults: ParallelWaggleDefaults | undefined,
  overrides: ParallelWaggleOverrides,
) {
  const settings: ParallelWaggleSettings = {
    workspace: overrides.workspace ?? defaults?.workspace ?? 'separate-worktrees',
    autoFuse: overrides.autoFuse ?? defaults?.autoFuse ?? false,
    fusionModel: overrides.fusionModel ?? defaults?.fusionModel ?? null,
    fusionThinkingLevel: defaults?.fusionThinkingLevel ?? DEFAULT_THINKING_LEVEL,
  }
  return settings
}

/** Why Send is off, or null when the message can go: two Attempts, a Fusion model for auto-fuse. */
export function parallelSendBlock(
  draft: ParallelWaggleDraft,
  defaults: ParallelWaggleDefaults | undefined,
) {
  const variants = draftVariants(draft)
  if (variants?.some((variant) => variant.models.length === 0)) {
    return 'variant-models' satisfies ParallelSendBlock
  }
  const total = totalGroupAttempts(draft)
  if (total < MIN_ATTEMPTS_PER_GROUP) return 'too-few' satisfies ParallelSendBlock
  if (total > MAX_ATTEMPTS_PER_GROUP) return 'too-many' satisfies ParallelSendBlock
  const settings = effectiveSettings(defaults, draft.overrides)
  if (settings.autoFuse && settings.fusionModel === null) {
    return 'fusion-model' satisfies ParallelSendBlock
  }
  return null
}

/** The line next to Send. */
export function parallelSendHint(
  block: ParallelSendBlock | null,
  models: readonly LineupModel[],
  draft?: ParallelWaggleDraft,
) {
  const total = draft ? totalGroupAttempts(draft) : totalAttempts(models)
  if (block === 'variant-models') return 'Each prompt variant needs a model'
  if (block === 'too-few') {
    return total === 0 ? 'Choose at least two attempts' : 'Add one more model or attempt'
  }
  if (block === 'too-many') return `At most ${String(MAX_ATTEMPTS_PER_GROUP)} attempts`
  if (block === 'fusion-model') return 'Choose a Fusion model'
  return `Send to ${attemptsLabel(total)}`
}

/**
 * "Separate worktrees · Fuse later": the options button's words. A Chat has no project folder to
 * share or branch, so its Attempts are Chats and only the Fusion part is left.
 */
export function parallelOptionsLabel(settings: ParallelWaggleSettings, chat: boolean) {
  const fusion = settings.autoFuse ? 'Auto-fuse' : 'Fuse later'
  if (chat) return fusion
  const where = settings.workspace === 'separate-worktrees' ? 'Separate worktrees' : 'Shared folder'
  return `${where} · ${fusion}`
}

/**
 * The command for one message. A setting this message did not change is left out, so the Host
 * applies the page's defaults as they are when it starts the group.
 */
export function createGroupCommand(input: {
  readonly idempotencyKey: string
  readonly projectPath: string | null
  readonly prompt: CreateParallelWaggleGroupCommand['prompt']
  readonly draft: ParallelWaggleDraft
  readonly defaults: ParallelWaggleDefaults | undefined
}) {
  const { draft, defaults } = input
  const settings = effectiveSettings(defaults, draft.overrides)
  const resolvedVariants = resolvedVariantsForSend(draft, input.prompt.text)
  const primaryPrompt = resolvedVariants?.[0]
    ? { text: resolvedVariants[0].text.trim(), attachments: input.prompt.attachments }
    : input.prompt
  const primaryModels = resolvedVariants?.[0]?.models ?? draft.models
  const command: CreateParallelWaggleGroupCommand = {
    idempotencyKey: input.idempotencyKey,
    projectPath: input.projectPath,
    prompt: primaryPrompt,
    models: primaryModels,
    ...(resolvedVariants
      ? {
          variants: resolvedVariants.map((variant) => ({
            label: variant.label,
            prompt: { text: variant.text.trim(), attachments: input.prompt.attachments },
            models: variant.models,
          })),
        }
      : {}),
    ...(draft.overrides.workspace === undefined ? {} : { workspace: draft.overrides.workspace }),
    ...(draft.overrides.autoFuse === undefined && draft.overrides.fusionModel === undefined
      ? {}
      : {
          fusion: {
            autoFuse: settings.autoFuse,
            fusionModel: settings.fusionModel,
            fusionThinkingLevel: settings.fusionThinkingLevel,
          },
        }),
  }
  return command
}
