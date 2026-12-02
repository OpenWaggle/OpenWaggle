import type { SupportedModelId } from '@shared/types/brand'
import { parseModelRef, type ProviderInfo } from '@shared/types/llm'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import { fallbackDefaultModel, resolveDefaultModel } from '@shared/utils/default-model-resolution'
import {
  type ProviderRestrictionScope,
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
 * The project's canonical path, as the Host keys its per-project settings: a recorded alias
 * resolves to the path it stands for, the way the provider restriction lookup resolves it.
 */
export function canonicalProjectPath(
  settings: Pick<Settings, 'projectPathAliases'>,
  projectPath: string,
) {
  return settings.projectPathAliases?.[projectPath] ?? projectPath
}

/**
 * The deliberate default a new Session in `projectPath` starts on, with every default skipped on
 * the way (ADR 0074). The same resolver the Session Host applies at lifecycle preparation, fed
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
  // An explicit undefined is "the project file names none": callers pass the provider store's
  // fields and the settings-file query's data as they are.
  readonly projectProviderOverride?: ProviderRestrictionScope | undefined
  // Also an explicit undefined when the project file has no shared default.
  readonly sharedDefaultModel?: string | undefined
}) {
  const { settings, projectPath } = input
  const restriction = projectProviderRestriction(
    settings,
    projectPath,
    input.projectProviderOverride,
  )
  const personal = projectPath
    ? settings.selectedModelsByProject[canonicalProjectPath(settings, projectPath)]
    : undefined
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
  // ADR 0071's enforcement leaves this model as it is: it is an enabled model of an allowed
  // provider, or the app-wide Default model when no enabled model has one, which enforcement
  // could only refuse, never replace.
  const modelId = fallbackDefaultModel({
    appWide: settings.selectedModel,
    enabledModels: settings.enabledModels,
    isAvailable,
    restriction,
  })
  return { ...resolution, modelId, derived: derivedDefaultModel(modelId, settings, restriction) }
}

/**
 * Which model ADR 0071's derived fallback left: an allowed enabled model, the app-wide Default
 * model when no enabled model is allowed, or none the Host can start on, because there is no
 * model at all or the project's providers refuse the app-wide one with nothing to replace it.
 */
function derivedDefaultModel(
  modelId: string,
  settings: Pick<Settings, 'enabledModels'>,
  restriction: { allows: (provider: string) => boolean },
) {
  const provider = parseModelRef(modelId.trim())?.provider
  if (!modelId.trim() || (provider !== undefined && !restriction.allows(provider))) {
    return 'none' as const
  }
  return settings.enabledModels.some((ref) => ref === modelId)
    ? ('enabled-model' as const)
    : ('app-wide' as const)
}
