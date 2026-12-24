import type { SupportedModelId } from '@shared/types/brand'
import type { Lineup, LineupModel } from '@shared/types/parallel-waggle'

/*
 * What the Ask other models picker (Parallel Waggle v1.1, decisions 4 and 8) starts with and how
 * it limits the list. A group starts from an existing Session, which joins it as an Attempt.
 * The limits come from the first load (`AskOtherModelsHostValues.limits`), so the picker's chunk
 * imports no constants module the first load shares.
 */

/** How many Attempts the picker may ask for. */
export interface AskLimits {
  readonly minPerModel: number
  readonly maxPerModel: number
  /** The Session counts as one Attempt of the group, so the models asked get at most the rest. */
  readonly maxAsked: number
}

export function askedAttempts(models: readonly Pick<LineupModel, 'attempts'>[]) {
  return models.reduce((total, entry) => total + entry.attempts, 0)
}

/**
 * What the picker starts with: the default Lineup's models, without the Session's own, which is
 * already in the group. Its Attempts are cut to the room the Session leaves. A model a hand-edited
 * file lists twice is asked once, as the picker's rows are keyed by model.
 */
export function askPreselection(
  lineup: Pick<Lineup, 'models'> | null,
  sourceModel: SupportedModelId | null,
  limits: Pick<AskLimits, 'maxAsked'>,
) {
  const kept: LineupModel[] = []
  let room = limits.maxAsked
  for (const entry of lineup?.models ?? []) {
    if (entry.model === sourceModel || room === 0) continue
    if (kept.some((already) => already.model === entry.model)) continue
    const attempts = Math.min(entry.attempts, room)
    kept.push({ ...entry, attempts })
    room -= attempts
  }
  return kept
}

/** The most Attempts one model may get: four, and no more than the group has room for. */
export function maxAskedAttempts(models: readonly LineupModel[], index: number, limits: AskLimits) {
  const others = askedAttempts(models) - (models[index]?.attempts ?? 0)
  return Math.max(limits.minPerModel, Math.min(limits.maxPerModel, limits.maxAsked - others))
}

export function hasRoomToAsk(models: readonly LineupModel[], limits: Pick<AskLimits, 'maxAsked'>) {
  return askedAttempts(models) < limits.maxAsked
}

export function withAttemptsAt(models: readonly LineupModel[], index: number, attempts: number) {
  return models.map((entry, position) => (position === index ? { ...entry, attempts } : entry))
}

export function withoutModelAt(models: readonly LineupModel[], index: number) {
  return models.filter((_entry, position) => position !== index)
}
