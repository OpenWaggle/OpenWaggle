import type { SupportedModelId } from '@shared/types/brand'
import type { ProviderInfo } from '@shared/types/llm'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import { fallbackDefaultModel, resolveDefaultModel } from '@shared/utils/default-model-resolution'
import {
  type ProviderRestrictionScope,
  resolveModelWithinProviderRestriction,
  resolveProviderRestriction,
} from '@shared/utils/provider-restriction'

export function catalogModel(providerModels: readonly ProviderInfo[], model: SupportedModelId) {
  for (const group of providerModels) {
    const found = group.models.find((candidate) => candidate.id === model)
    if (found) return { ...found, providerName: group.displayName }
  }
  return undefined
}

/**
 * Whether Pi reports a model available in the loaded catalog. Before a catalog has loaded nothing
 * is known to be unavailable, so no default is skipped for that.
 */
export function catalogAvailability(providerModels: readonly ProviderInfo[]) {
  const available = new Set<string>()
  for (const group of providerModels) {
    for (const model of group.models) if (model.available) available.add(model.id)
  }
  return (modelId: string) => providerModels.length === 0 || available.has(modelId)
}

/** A restriction that allows every provider, for an app-wide view with no project. */
const UNRESTRICTED = { allows: () => true }

/**
 * A project's effective provider restriction: the app-wide choice narrowed by the path scopes
 * containing the project and the project file's own scope.
 */
export function projectProviderRestriction(
  settings: Pick<
    Settings,
    'providerRestrictions' | 'providerRestrictionsByPath' | 'projectPathAliases'
  >,
  projectPath: string | null,
  projectProviderOverride?: ProviderRestrictionScope,
) {
  if (!projectPath) return UNRESTRICTED
  return resolveProviderRestriction({
    projectPath,
    byPath: settings.providerRestrictionsByPath,
    ...(projectProviderOverride !== undefined ? { projectOverride: projectProviderOverride } : {}),
    appWide: settings.providerRestrictions,
    ...(settings.projectPathAliases ? { aliases: settings.projectPathAliases } : {}),
  })
}

/** The opened project's effective provider restriction, or null without a project. */
export function resolveProjectProviderRestriction(
  settings: Settings,
  projectProviderOverride?: ProviderRestrictionScope,
) {
  return settings.projectPath
    ? projectProviderRestriction(settings, settings.projectPath, projectProviderOverride)
    : null
}

/**
 * The deliberate default a new Session in `projectPath` starts on, with every default skipped on
 * the way (ADR 0073). The same resolver the Session Host applies at lifecycle preparation, fed
 * the renderer's catalog and settings; with none usable, ADR 0071's derived fallback.
 */
export function projectDefaultModel(input: {
  readonly providerModels: readonly ProviderInfo[]
  readonly settings: Pick<
    Settings,
    | 'selectedModel'
    | 'selectedModelsByProject'
    | 'enabledModels'
    | 'providerRestrictions'
    | 'providerRestrictionsByPath'
    | 'projectPathAliases'
  >
  readonly projectPath: string | null
  readonly projectProviderOverride?: ProviderRestrictionScope
  readonly sharedDefaultModel?: string
}) {
  const { settings, projectPath } = input
  const restriction = projectProviderRestriction(
    settings,
    projectPath,
    input.projectProviderOverride,
  )
  const personal = projectPath ? settings.selectedModelsByProject[projectPath] : undefined
  const isAvailable = catalogAvailability(input.providerModels)
  const resolution = resolveDefaultModel({
    ...(personal ? { personal } : {}),
    ...(input.sharedDefaultModel ? { shared: input.sharedDefaultModel } : {}),
    appWide: settings.selectedModel,
    builtIn: DEFAULT_SETTINGS.selectedModel,
    isAvailable,
    restriction,
  })
  if (resolution.modelId !== null) return { ...resolution, modelId: resolution.modelId }
  const fallback = fallbackDefaultModel({
    appWide: settings.selectedModel,
    enabledModels: settings.enabledModels,
    isAvailable,
    restriction,
  })
  // The same ADR 0071 step the main process applies to a derived model.
  const derived = resolveModelWithinProviderRestriction({
    modelId: fallback,
    named: false,
    restriction,
    enabledModels: settings.enabledModels,
  })
  return { ...resolution, modelId: derived.kind === 'allowed' ? derived.modelId : fallback }
}
