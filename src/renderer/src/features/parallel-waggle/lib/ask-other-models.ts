import {
  MAX_ATTEMPTS_PER_GROUP,
  MAX_ATTEMPTS_PER_MODEL,
  MIN_ATTEMPTS_PER_MODEL,
} from '@shared/constants/parallel-waggle'
import type { SupportedModelId } from '@shared/types/brand'
import type { Lineup, LineupModel } from '@shared/types/parallel-waggle'

/*
 * What the Ask other models picker (Parallel Waggle v1.1, decisions 4 and 8) starts with and how
 * it limits the list. A group starts from an existing Session, which joins it as an Attempt.
 */

/** The Session counts as one Attempt of the group, so the models asked add up to at most the rest. */
export const MAX_ASKED_ATTEMPTS = MAX_ATTEMPTS_PER_GROUP - 1

export function askedAttempts(models: readonly Pick<LineupModel, 'attempts'>[]) {
  return models.reduce((total, entry) => total + entry.attempts, 0)
}

/**
 * What the picker starts with: the default Lineup's models, without the Session's own, which is
 * already in the group. Its Attempts are cut to the room the Session leaves.
 */
export function askPreselection(
  lineup: Pick<Lineup, 'models'> | null,
  sourceModel: SupportedModelId | null,
) {
  const kept: LineupModel[] = []
  let room = MAX_ASKED_ATTEMPTS
  for (const entry of lineup?.models ?? []) {
    if (entry.model === sourceModel || room === 0) continue
    const attempts = Math.min(entry.attempts, room)
    kept.push({ ...entry, attempts })
    room -= attempts
  }
  return kept
}

/** The most Attempts one model may get: four, and no more than the group has room for. */
export function maxAskedAttempts(models: readonly LineupModel[], index: number) {
  const others = askedAttempts(models) - (models[index]?.attempts ?? 0)
  return Math.max(
    MIN_ATTEMPTS_PER_MODEL,
    Math.min(MAX_ATTEMPTS_PER_MODEL, MAX_ASKED_ATTEMPTS - others),
  )
}

export function hasRoomToAsk(models: readonly LineupModel[]) {
  return askedAttempts(models) < MAX_ASKED_ATTEMPTS
}

export function withAttemptsAt(models: readonly LineupModel[], index: number, attempts: number) {
  return models.map((entry, position) => (position === index ? { ...entry, attempts } : entry))
}

export function withoutModelAt(models: readonly LineupModel[], index: number) {
  return models.filter((_entry, position) => position !== index)
}
