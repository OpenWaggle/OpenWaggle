import type { ProviderAuthSource, ProviderInfo } from '@shared/types/llm'

/**
 * Which providers and models the first run prefers and enables (docs/specs/first-run-onboarding.md),
 * part of the first-run chunk: the rule useAutomaticModels loads, and the dialog's FIRST_RUN_HOST. Every
 * provider, model and credential comes from Pi's catalog; these lists only order what Pi reports,
 * so the providers most people already have come first, a provider Pi does not report is never
 * shown, and **Show all** lists every one Pi reports.
 */
export const FIRST_RUN_SUBSCRIPTION_ORDER = ['anthropic', 'openai-codex', 'github-copilot']

/** A subscription sign-in first, then a saved key, then a key Pi found on the machine. */
const SOURCE_PREFERENCE: readonly ProviderAuthSource[] = [
  'oauth',
  'api-key',
  'environment-or-custom',
]

function orderIndex(order: readonly string[], provider: string) {
  const index = order.indexOf(provider)
  return index === -1 ? order.length : index
}

/** `providers` reordered by `order`, the rest after them in Pi's order, as a new array. */
export function orderProviders(providers: readonly ProviderInfo[], order: readonly string[]) {
  return providers
    .map((provider, index) => ({ provider, index }))
    .sort(
      (left, right) =>
        orderIndex(order, left.provider.provider) - orderIndex(order, right.provider.provider) ||
        left.index - right.index,
    )
    .map(({ provider }) => provider)
}

/** Providers Pi can run a model of now: signed in, a saved key, or a key it found itself. */
export function connectedProviders(providers: readonly ProviderInfo[]) {
  return providers.filter(
    (provider) => provider.auth.configured && provider.models.some((model) => model.available),
  )
}

/** A provider with this many models or fewer starts with all of them on. */
export const FIRST_RUN_SMALL_CATALOG_SIZE = 5

/** The models of `provider` a person can turn on: physical ones Pi can run now. */
export function runnableModels(provider: ProviderInfo) {
  return provider.models.filter((model) => model.available && model.virtual !== true)
}

/** Pi's own default model of `provider` (`defaultModelId`, from the Host), when it can run now. */
export function piDefaultModel(provider: ProviderInfo) {
  const { defaultModelId } = provider
  if (defaultModelId === undefined) return null
  return runnableModels(provider).find((model) => model.modelId === defaultModelId) ?? null
}

/**
 * The models a provider starts with when it is connected: its whole catalog when that is small,
 * otherwise Pi's default, otherwise none, and the person picks one on the Models page.
 */
export function startingModels(provider: ProviderInfo) {
  const models = runnableModels(provider)
  if (models.length <= FIRST_RUN_SMALL_CATALOG_SIZE) return models
  const piDefault = piDefaultModel(provider)
  return piDefault ? [piDefault] : []
}

/** Connected providers, the one the person most likely meant to use first. */
export function preferredConnectedProviders(providers: readonly ProviderInfo[]) {
  const connected = orderProviders(connectedProviders(providers), FIRST_RUN_SUBSCRIPTION_ORDER)
  // `orderProviders` returns a new array, so sorting it leaves the provider store's list alone.
  return connected.sort(
    (left, right) =>
      orderIndex(SOURCE_PREFERENCE, left.auth.source) -
      orderIndex(SOURCE_PREFERENCE, right.auth.source),
  )
}

/** The provider the person most likely meant to use: a sign-in, then a saved key, then a found one. */
export function preferredConnectedProvider(providers: readonly ProviderInfo[]) {
  return preferredConnectedProviders(providers)[0] ?? null
}

/** Whether one of the enabled models can run now, so the composer has a model to send with. */
export function hasRunnableEnabledModel(
  providers: readonly ProviderInfo[],
  enabledModels: readonly string[],
) {
  const enabled = new Set(enabledModels)
  return providers.some((provider) =>
    provider.models.some((model) => model.available && enabled.has(model.id)),
  )
}

/**
 * What to turn on when no enabled model can run, wherever the provider was connected: the
 * starting models of the most likely provider not done yet. A provider counts as done once, so
 * models the person turns off stay off. Null when a model can run or nothing is left to try.
 */
export function automaticModels(
  providers: readonly ProviderInfo[],
  enabledModels: readonly string[],
  done: readonly string[],
) {
  if (hasRunnableEnabledModel(providers, enabledModels)) return null
  const doneProviders = new Set(done)
  for (const provider of preferredConnectedProviders(providers)) {
    if (doneProviders.has(provider.provider)) continue
    const models = startingModels(provider)
    if (models.length > 0) {
      return { provider: provider.provider, modelIds: models.map((model) => model.id) }
    }
  }
  return null
}
