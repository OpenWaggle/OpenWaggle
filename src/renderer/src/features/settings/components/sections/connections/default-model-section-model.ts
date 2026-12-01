import type { Settings } from '@shared/types/settings'
import { canonicalProjectPath } from '@/features/providers/state'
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
