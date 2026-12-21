import { MIN_ATTEMPTS_PER_GROUP } from '@shared/constants/parallel-waggle'
import type { ParallelWaggleMemberId, SupportedModelId } from '@shared/types/brand'
import type { ParallelWaggleGroupSummary } from '@shared/types/parallel-waggle'
import type { ThinkingLevel } from '@shared/types/settings'
import { useState } from 'react'
import {
  attemptsOf,
  fusionModeFor,
  fusionsOf,
  memberIsDone,
  modelThinkingLevels,
  thinkingLevelFor,
} from '../lib/parallel-waggle-groups'
import { useFusionModels } from './useFusionModels'

interface FuseDraft {
  readonly selected: readonly ParallelWaggleMemberId[]
  readonly model: SupportedModelId | null
  readonly thinkingLevel: ThinkingLevel
}

/**
 * The Fusion model a new selection starts with: the group's own, else the one the latest Fusion
 * used, else the first Attempt's, as long as the picker offers it; else the first it does.
 */
function defaultFusionModel(
  group: ParallelWaggleGroupSummary,
  offered: readonly SupportedModelId[],
) {
  const candidates = [
    group.fusionModel,
    fusionsOf(group)[0]?.model,
    attemptsOf(group)[0]?.model,
  ].filter((model) => model !== null && model !== undefined)
  const offeredSet = new Set(offered)
  return candidates.find((model) => offeredSet.has(model)) ?? offered[0] ?? null
}

/**
 * The Fuse flow of a group's Overview: "Fuse results" opens selection mode with every finished
 * Attempt chosen, a Fusion model, and "Start fusion" for two or more (ADR 0100). The Host starts
 * the Fusion; the caller opens its Session.
 */
export function useFuseFlow(group: ParallelWaggleGroupSummary) {
  const { models, providerModels } = useFusionModels()
  const [draft, setDraft] = useState<FuseDraft | null>(null)
  const attempts = attemptsOf(group)

  function start() {
    const offered = models.map((model) => model.id)
    const model = defaultFusionModel(group, offered)
    setDraft({
      selected: attempts.filter(memberIsDone).map((member) => member.id),
      model,
      thinkingLevel:
        model === null
          ? group.fusionThinkingLevel
          : thinkingLevelFor(modelThinkingLevels(providerModels, model), group.fusionThinkingLevel),
    })
  }

  function toggle(memberId: ParallelWaggleMemberId) {
    setDraft((current) =>
      current === null
        ? current
        : {
            ...current,
            selected: current.selected.includes(memberId)
              ? current.selected.filter((id) => id !== memberId)
              : [...current.selected, memberId],
          },
    )
  }

  function chooseModel(model: SupportedModelId) {
    setDraft((current) =>
      current === null
        ? current
        : {
            ...current,
            model,
            thinkingLevel: thinkingLevelFor(
              modelThinkingLevels(providerModels, model),
              current.thinkingLevel,
            ),
          },
    )
  }

  function chooseThinkingLevel(thinkingLevel: ThinkingLevel) {
    setDraft((current) => (current === null ? current : { ...current, thinkingLevel }))
  }

  // A member that left the group, or is no longer finished, drops out of the selection.
  const stillFinished = new Set(attempts.filter(memberIsDone).map((member) => member.id))
  const selected = draft?.selected.filter((id) => stillFinished.has(id)) ?? []
  const selectedIds = new Set(selected)
  const selectedAttempts = attempts.filter((member) => selectedIds.has(member.id))
  const activeModel = draft?.model ?? null
  const activeThinking = draft?.thinkingLevel ?? group.fusionThinkingLevel
  const offeredThinking =
    activeModel === null ? undefined : modelThinkingLevels(providerModels, activeModel)
  const thinkingLevels: readonly ThinkingLevel[] =
    offeredThinking && offeredThinking.length > 0
      ? offeredThinking.includes(activeThinking)
        ? offeredThinking
        : [...offeredThinking, activeThinking]
      : [activeThinking]

  return {
    active: draft !== null,
    selected,
    selectedIds,
    model: activeModel,
    thinkingLevel: activeThinking,
    thinkingLevels,
    models,
    mode: fusionModeFor(group, selectedAttempts),
    canStart: draft !== null && draft.model !== null && selected.length >= MIN_ATTEMPTS_PER_GROUP,
    start,
    cancel: () => setDraft(null),
    toggle,
    chooseModel,
    chooseThinkingLevel,
  }
}
