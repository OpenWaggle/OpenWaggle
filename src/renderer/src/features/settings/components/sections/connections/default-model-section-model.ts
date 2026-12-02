import type { Settings } from '@shared/types/settings'
import { canonicalProjectPath, type projectDefaultModel } from '@/features/providers/state'
import type {
  DefaultModelLayer,
  DefaultModelSkipReason,
} from '@shared/utils/default-model-resolution'

/** The column or row each default is set in, as the section names it. */
export const DEFAULT_MODEL_LAYER_LABELS = {
  personal: 'Only me',
  shared: 'Shared',
  app: 'All projects',
  'built-in': 'OpenWaggle default',
} as const satisfies Record<DefaultModelLayer, string>

/** Why a default was skipped, said from the person's side. */
export const DEFAULT_MODEL_SKIP_REASONS = {
  unavailable: 'not available to you',
  refused: "refused by this project's providers",
} as const satisfies Record<DefaultModelSkipReason, string>

/**
 * Where the model came from when no default can run (ADR 0071's derived fallback): the first
 * enabled model of an allowed provider, or the app-wide Default model when no enabled model is
 * allowed. With neither, a new Session there has no model to start on.
 */
const DERIVED_DEFAULT_MODEL_LABELS = {
  'enabled-model': 'First allowed enabled model',
  'app-wide': 'All projects, with no enabled model to replace it',
} as const

/**
 * What In use says a new Session in the project starts on, and where that model came from. With
 * no model to start on it says so, and why, instead of naming an empty model.
 */
export function inUseLabel(
  resolution: ReturnType<typeof projectDefaultModel>,
  modelName: (modelId: string) => string,
) {
  if (resolution.layer !== null) {
    return `${modelName(resolution.modelId)} · ${DEFAULT_MODEL_LAYER_LABELS[resolution.layer]}`
  }
  if (resolution.derived === 'none') {
    return 'No model available · No enabled model from an allowed provider'
  }
  return `${modelName(resolution.modelId)} · ${DERIVED_DEFAULT_MODEL_LABELS[resolution.derived]}`
}

/**
 * The projects whose settings file may hold a shared default: every project the app lists, every
 * project with a personal default, and the ones added in the section. Each is listed once, under
 * the canonical path the Host keys it by, so an alias and the path it stands for share one row.
 */
export function defaultModelCandidateProjects(
  settings: Pick<Settings, 'recentProjects' | 'selectedModelsByProject' | 'projectPathAliases'>,
  added: readonly string[],
) {
  const paths = [...settings.recentProjects, ...Object.keys(settings.selectedModelsByProject)]
  return [...new Set([...paths, ...added].map((path) => canonicalProjectPath(settings, path)))]
}
