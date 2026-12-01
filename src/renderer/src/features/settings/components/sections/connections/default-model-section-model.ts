import type { Settings } from '@shared/types/settings'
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

/** Shown when no default can run and the first enabled model of an allowed provider is used. */
export const DERIVED_DEFAULT_MODEL_LABEL = 'First allowed enabled model'

/**
 * The projects whose settings file may hold a shared default: every project the app lists, every
 * project with a personal default, and the ones added in the section.
 */
export function defaultModelCandidateProjects(
  settings: Pick<Settings, 'recentProjects' | 'selectedModelsByProject'>,
  added: readonly string[],
) {
  return [
    ...new Set([
      ...settings.recentProjects,
      ...Object.keys(settings.selectedModelsByProject),
      ...added,
    ]),
  ]
}

/** The last path segment, so a long path still names its project at a glance. */
export function projectLabel(projectPath: string) {
  const trimmed = projectPath.replace(/[\\/]+$/u, '')
  return trimmed.split(/[\\/]/u).pop() || projectPath
}
