import {
  MAX_ATTEMPTS_PER_GROUP,
  MAX_ATTEMPTS_PER_MODEL,
  MIN_ATTEMPTS_PER_GROUP,
  MIN_ATTEMPTS_PER_MODEL,
} from '@shared/constants/parallel-waggle'
import type { SupportedModelId } from '@shared/types/brand'
import { generateDisplayName, parseModelRef, type ProviderInfo } from '@shared/types/llm'
import type { Lineup, LineupInput, LineupModel } from '@shared/types/parallel-waggle'
import { DEFAULT_THINKING_LEVEL, type ThinkingLevel } from '@shared/types/settings'

/*
 * The Waggle Mode page's view of a Lineup: a saved, named set of models for Parallel Waggle, each
 * with a thinking level and a number of Attempts (CONTEXT.md, "Lineup").
 */

const NEW_LINEUP_NAME = 'New lineup'
const COPY_SUFFIX = ' copy'

export function lineupName(lineup: Pick<Lineup, 'name'>) {
  return lineup.name.trim() || 'Untitled lineup'
}

export function totalAttempts(models: readonly Pick<LineupModel, 'attempts'>[]) {
  return models.reduce((total, entry) => total + entry.attempts, 0)
}

/** The most Attempts one model of the lineup may get: four, and no more than the group has room for. */
export function maxAttemptsFor(models: readonly LineupModel[], index: number) {
  const others = totalAttempts(models) - (models[index]?.attempts ?? 0)
  return Math.max(
    MIN_ATTEMPTS_PER_MODEL,
    Math.min(MAX_ATTEMPTS_PER_MODEL, MAX_ATTEMPTS_PER_GROUP - others),
  )
}

export function lineupHasRoom(models: readonly LineupModel[]) {
  return totalAttempts(models) < MAX_ATTEMPTS_PER_GROUP
}

/** A lineup a message can be sent to needs at least two Attempts in all. */
export function lineupIsTooSmall(models: readonly LineupModel[]) {
  return totalAttempts(models) < MIN_ATTEMPTS_PER_GROUP
}

export function lineupCanBeSaved(lineup: Pick<Lineup, 'name' | 'models'>) {
  return (
    lineup.name.trim().length > 0 &&
    lineup.models.length > 0 &&
    totalAttempts(lineup.models) <= MAX_ATTEMPTS_PER_GROUP
  )
}

export function lineupInput(lineup: Lineup) {
  const input: LineupInput = { id: lineup.id, name: lineup.name, models: lineup.models }
  return input
}

/** Medium when the model has it, else the nearest level it does have. */
export function thinkingLevelFor(available: readonly ThinkingLevel[] | undefined) {
  if (!available || available.length === 0 || available.includes(DEFAULT_THINKING_LEVEL)) {
    return DEFAULT_THINKING_LEVEL
  }
  return available.at(-1) ?? DEFAULT_THINKING_LEVEL
}

export function lineupModelEntry(
  model: SupportedModelId,
  available: readonly ThinkingLevel[] | undefined,
) {
  const entry: LineupModel = {
    model,
    thinkingLevel: thinkingLevelFor(available),
    attempts: MIN_ATTEMPTS_PER_MODEL,
  }
  return entry
}

export function newLineupInput(first: LineupModel) {
  const input: LineupInput = { name: NEW_LINEUP_NAME, models: [first] }
  return input
}

export function duplicateLineupInput(source: Lineup) {
  const input: LineupInput = { name: `${lineupName(source)}${COPY_SUFFIX}`, models: source.models }
  return input
}

export function withModelAt(
  models: readonly LineupModel[],
  index: number,
  patch: Partial<LineupModel>,
) {
  return models.map((entry, position) => (position === index ? { ...entry, ...patch } : entry))
}

export function withoutModelAt(models: readonly LineupModel[], index: number) {
  return models.filter((_entry, position) => position !== index)
}

/** What the page shows for a model ref: the catalog's name, else one made from the ref. */
export function lineupModelName(providerModels: readonly ProviderInfo[], model: SupportedModelId) {
  for (const group of providerModels) {
    const found = group.models.find((candidate) => candidate.id === model)
    if (found) return found.name.trim() || found.modelId
  }
  return generateDisplayName(parseModelRef(model)?.modelId ?? model)
}

export function lineupModelProvider(model: SupportedModelId) {
  return parseModelRef(model)?.provider ?? ''
}

/** The thinking levels the catalog lists for a model, or undefined when it is not in the catalog. */
export function lineupModelThinkingLevels(
  providerModels: readonly ProviderInfo[],
  model: SupportedModelId,
) {
  for (const group of providerModels) {
    const found = group.models.find((candidate) => candidate.id === model)
    if (found) return found.availableThinkingLevels
  }
  return undefined
}

/** The distinct providers of a lineup's models, in order, for the icons on its card. */
export function lineupProviders(models: readonly LineupModel[]) {
  return [...new Set(models.map((entry) => lineupModelProvider(entry.model)))]
}

/** "Opus 5.5, GPT-6.1 Sol ×2": the card's line of models. */
export function lineupModelsLine(
  providerModels: readonly ProviderInfo[],
  models: readonly LineupModel[],
) {
  return models
    .map((entry) => {
      const name = lineupModelName(providerModels, entry.model)
      return entry.attempts > 1 ? `${name} ×${String(entry.attempts)}` : name
    })
    .join(', ')
}
