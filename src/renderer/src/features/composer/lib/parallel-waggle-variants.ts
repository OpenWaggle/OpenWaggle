import {
  MAX_ATTEMPTS_PER_GROUP,
  MAX_ATTEMPTS_PER_MODEL,
  MAX_PROMPT_VARIANTS,
  MIN_ATTEMPTS_PER_MODEL,
} from '@shared/constants/parallel-waggle'
import type { LineupId, SupportedModelId } from '@shared/types/brand'
import type { LineupModel, ParallelWaggleWorkspaceMode } from '@shared/types/parallel-waggle'

const VARIANT_LABEL_CODE_START = 65

/** What this message changes about the page-wide "Running and fusing" defaults. */
export interface ParallelWaggleOverrides {
  readonly workspace?: ParallelWaggleWorkspaceMode
  readonly autoFuse?: boolean
  readonly fusionModel?: SupportedModelId
}

/** One prompt tab in a multi-variant Parallel Waggle draft (A, B, …). */
export interface ParallelWagglePromptVariant {
  readonly label: string
  readonly text: string
  readonly models: readonly LineupModel[]
}

export interface ParallelWaggleDraft {
  readonly models: readonly LineupModel[]
  /** The Lineup the models were filled from, as saved, to tell when they were edited. */
  readonly lineup: {
    readonly id: LineupId
    readonly name: string
    readonly models: readonly LineupModel[]
  } | null
  readonly overrides: ParallelWaggleOverrides
  /** When > 1 prompt variant is active (A/B prompts); `models` mirrors the active variant's models. */
  readonly variants?: readonly ParallelWagglePromptVariant[]
  readonly activeVariantIndex?: number
}

export interface VariantTransition {
  readonly draft: ParallelWaggleDraft
  readonly editorText: string
}

export function variantLabelAt(index: number) {
  return String.fromCharCode(VARIANT_LABEL_CODE_START + index)
}

export function draftVariants(draft: ParallelWaggleDraft) {
  return draft.variants && draft.variants.length > 1 ? draft.variants : null
}

export function activeVariantIndexOf(draft: ParallelWaggleDraft) {
  const variants = draftVariants(draft)
  if (!variants) return 0
  const index = draft.activeVariantIndex ?? 0
  return Math.max(0, Math.min(variants.length - 1, index))
}

function sumAttempts(models: readonly Pick<LineupModel, 'attempts'>[]) {
  return models.reduce((total, entry) => total + entry.attempts, 0)
}

export function totalGroupAttempts(draft: ParallelWaggleDraft) {
  const variants = draftVariants(draft)
  if (!variants) return sumAttempts(draft.models)
  return variants.reduce((total, variant) => total + sumAttempts(variant.models), 0)
}

export function otherVariantsAttempts(draft: ParallelWaggleDraft) {
  const variants = draftVariants(draft)
  if (!variants) return 0
  const active = activeVariantIndexOf(draft)
  return variants.reduce(
    (total, variant, index) => (index === active ? total : total + sumAttempts(variant.models)),
    0,
  )
}

export function hasRoomInDraft(draft: ParallelWaggleDraft) {
  return totalGroupAttempts(draft) < MAX_ATTEMPTS_PER_GROUP
}

export function maxAttemptsInDraft(draft: ParallelWaggleDraft, index: number) {
  const others =
    otherVariantsAttempts(draft) + sumAttempts(draft.models) - (draft.models[index]?.attempts ?? 0)
  return Math.max(
    MIN_ATTEMPTS_PER_MODEL,
    Math.min(MAX_ATTEMPTS_PER_MODEL, MAX_ATTEMPTS_PER_GROUP - others),
  )
}

export function syncActiveVariantModels(
  draft: ParallelWaggleDraft,
  models: readonly LineupModel[],
  lineup: ParallelWaggleDraft['lineup'],
) {
  const variants = draftVariants(draft)
  if (!variants) return { ...draft, models, lineup } satisfies ParallelWaggleDraft
  const active = activeVariantIndexOf(draft)
  return {
    ...draft,
    models,
    lineup,
    variants: variants.map((variant, index) =>
      index === active ? { ...variant, models } : variant,
    ),
    activeVariantIndex: active,
  } satisfies ParallelWaggleDraft
}

/** Clones models up to whatever attempt slots remain in the 16-attempt group budget. */
function cloneModelsWithinBudget(models: readonly LineupModel[], budget: number) {
  let remaining = Math.max(0, budget)
  const cloned: LineupModel[] = []
  for (const entry of models) {
    if (remaining <= 0) break
    const attempts = Math.min(entry.attempts, remaining)
    cloned.push({ ...entry, attempts })
    remaining -= attempts
  }
  return cloned
}

export function canAddPromptVariant(draft: ParallelWaggleDraft) {
  return (draft.variants?.length ?? 1) < MAX_PROMPT_VARIANTS
}

/**
 * Adds a new prompt variant cloned from the active tab (matching OpenChamber), saving the
 * composer's current text into the active tab first and switching to the new tab.
 */
export function withVariantAdded(draft: ParallelWaggleDraft, currentEditorText: string) {
  if (!canAddPromptVariant(draft)) {
    return { draft, editorText: currentEditorText } satisfies VariantTransition
  }
  const existing = draftVariants(draft)
  const baseVariants: readonly ParallelWagglePromptVariant[] = existing
    ? existing.map((variant, index) =>
        index === activeVariantIndexOf(draft)
          ? { ...variant, text: currentEditorText, models: draft.models }
          : variant,
      )
    : [{ label: variantLabelAt(0), text: currentEditorText, models: draft.models }]
  const source = baseVariants[existing ? activeVariantIndexOf(draft) : 0]
  const used = baseVariants.reduce((total, variant) => total + sumAttempts(variant.models), 0)
  const nextModels = cloneModelsWithinBudget(
    source?.models ?? draft.models,
    MAX_ATTEMPTS_PER_GROUP - used,
  )
  const nextVariant: ParallelWagglePromptVariant = {
    label: variantLabelAt(baseVariants.length),
    text: source?.text ?? currentEditorText,
    models: nextModels,
  }
  const variants = [...baseVariants, nextVariant]
  const activeVariantIndex = variants.length - 1
  return {
    draft: {
      ...draft,
      models: nextVariant.models,
      lineup: null,
      variants,
      activeVariantIndex,
    },
    editorText: nextVariant.text,
  } satisfies VariantTransition
}

export function withVariantSwitched(
  draft: ParallelWaggleDraft,
  targetIndex: number,
  currentEditorText: string,
) {
  const existing = draftVariants(draft)
  if (!existing) return { draft, editorText: currentEditorText } satisfies VariantTransition
  const active = activeVariantIndexOf(draft)
  const target = existing[targetIndex]
  if (!target || targetIndex === active) {
    return { draft, editorText: currentEditorText } satisfies VariantTransition
  }
  const variants = existing.map((variant, index) =>
    index === active ? { ...variant, text: currentEditorText, models: draft.models } : variant,
  )
  return {
    draft: {
      ...draft,
      models: target.models,
      lineup: null,
      variants,
      activeVariantIndex: targetIndex,
    },
    editorText: target.text,
  } satisfies VariantTransition
}

export function withVariantRemoved(
  draft: ParallelWaggleDraft,
  targetIndex: number,
  currentEditorText: string,
) {
  const existing = draftVariants(draft)
  if (!existing) return { draft, editorText: currentEditorText } satisfies VariantTransition
  const active = activeVariantIndexOf(draft)
  const withText = existing.map((variant, index) =>
    index === active ? { ...variant, text: currentEditorText, models: draft.models } : variant,
  )
  const remaining = withText
    .filter((_variant, index) => index !== targetIndex)
    .map((variant, index) => ({ ...variant, label: variantLabelAt(index) }))
  if (remaining.length <= 1) {
    const only = remaining[0]
    const nextDraft: ParallelWaggleDraft = {
      models: only?.models ?? [],
      lineup: null,
      overrides: draft.overrides,
    }
    return { draft: nextDraft, editorText: only?.text ?? '' } satisfies VariantTransition
  }
  const nextActive = Math.min(
    targetIndex <= active && active > 0 ? active - 1 : active,
    remaining.length - 1,
  )
  const activeVariant = remaining[nextActive]
  return {
    draft: {
      ...draft,
      models: activeVariant?.models ?? [],
      lineup: null,
      variants: remaining,
      activeVariantIndex: nextActive,
    },
    editorText: activeVariant?.text ?? '',
  } satisfies VariantTransition
}

export function resolvedVariantsForSend(draft: ParallelWaggleDraft, currentText: string) {
  const existing = draftVariants(draft)
  if (!existing) return null
  const active = activeVariantIndexOf(draft)
  return existing.map((variant, index) =>
    index === active ? { ...variant, text: currentText, models: draft.models } : variant,
  )
}

export function incompleteVariantLabel(
  variants: readonly ParallelWagglePromptVariant[],
  hasAttachments: boolean,
) {
  for (const variant of variants) {
    const hasPrompt = variant.text.trim().length > 0 || hasAttachments
    if (!hasPrompt || variant.models.length === 0) return variant.label
  }
  return null
}
