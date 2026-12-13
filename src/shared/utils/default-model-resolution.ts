import { parseModelRef } from '../types/llm'
import type { ResolvedProviderRestriction } from './provider-restriction'

/**
 * Which deliberate default a new Session starts on (ADR 0074; CONTEXT.md, "Default model" and
 * "Project default model"). The main process applies it at Session lifecycle preparation and the
 * renderer shows the same answer, so both call this one resolver with their own inputs.
 */

/** Where a default came from, in the order they are tried. */
export type DefaultModelLayer = 'personal' | 'shared' | 'app' | 'built-in'

/** Why a default was passed over for the next one. */
export type DefaultModelSkipReason = 'unavailable' | 'refused'

export interface SkippedDefaultModel {
  readonly layer: DefaultModelLayer
  readonly modelId: string
  readonly reason: DefaultModelSkipReason
}

export interface DefaultModelCandidates {
  /** This person's default for the project, from the app's settings store. */
  readonly personal?: string
  /** The project's shared default, the top-level `defaultModel` in its settings file. */
  readonly shared?: string
  /** The app-wide Default model (`Settings.selectedModel`). */
  readonly appWide: string
  /** OpenWaggle's built-in model (`DEFAULT_SETTINGS.selectedModel`). */
  readonly builtIn: string
  /** Whether Pi reports the model available. Enabled models play no part. */
  readonly isAvailable: (modelId: string) => boolean
  /** The project's Provider restriction; a default whose provider it refuses is skipped. */
  readonly restriction: ResolvedProviderRestriction
}

export interface DefaultModelResolution {
  /** The default a new Session starts on, or null when none of them can run. */
  readonly modelId: string | null
  readonly layer: DefaultModelLayer | null
  /** Defaults passed over on the way, in order, with why. */
  readonly skipped: readonly SkippedDefaultModel[]
}

function candidatesInOrder(input: DefaultModelCandidates) {
  const ordered: { readonly layer: DefaultModelLayer; readonly modelId: string | undefined }[] = [
    { layer: 'personal', modelId: input.personal },
    { layer: 'shared', modelId: input.shared },
    { layer: 'app', modelId: input.appWide },
    { layer: 'built-in', modelId: input.builtIn },
  ]
  return ordered.flatMap(({ layer, modelId }) => {
    const trimmed = modelId?.trim()
    return trimmed ? [{ layer, modelId: trimmed }] : []
  })
}

function skipReason(input: DefaultModelCandidates, modelId: string) {
  const provider = parseModelRef(modelId)?.provider
  if (provider !== undefined && !input.restriction.allows(provider)) return 'refused'
  return input.isAvailable(modelId) ? null : 'unavailable'
}

/**
 * The first default that can run: one whose provider the project's restriction allows and that Pi
 * reports available. Null when none can, so the caller applies ADR 0071's derived fallback.
 */
export function resolveDefaultModel(input: DefaultModelCandidates) {
  const skipped: SkippedDefaultModel[] = []
  for (const candidate of candidatesInOrder(input)) {
    const reason = skipReason(input, candidate.modelId)
    if (reason === null) return { ...candidate, skipped } satisfies DefaultModelResolution
    skipped.push({ ...candidate, reason })
  }
  return { modelId: null, layer: null, skipped } satisfies DefaultModelResolution
}

/**
 * The model to start on when no default can run (ADR 0074 → ADR 0071's derived fallback): the
 * first enabled model of an allowed provider, preferring one Pi reports available. Without any,
 * the app-wide Default model, which ADR 0071 enforcement then re-derives or refuses.
 */
export function fallbackDefaultModel(input: {
  readonly appWide: string
  readonly enabledModels: readonly string[]
  readonly isAvailable: (modelId: string) => boolean
  readonly restriction: ResolvedProviderRestriction
}) {
  const allowed = input.enabledModels.filter((modelId) => {
    const provider = parseModelRef(modelId)?.provider
    return provider !== undefined && input.restriction.allows(provider)
  })
  return allowed.find(input.isAvailable) ?? allowed[0] ?? input.appWide
}
