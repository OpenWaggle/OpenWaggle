import type { ProviderAuthSource, ProviderInfo } from '@shared/types/llm'

/**
 * Which providers and model the first-run dialog suggests and enables
 * (docs/specs/first-run-onboarding.md). Every provider, model and credential comes from Pi's
 * catalog; these lists only order what Pi reports, so the providers most people already have come
 * first, a provider Pi does not report is never shown, and **Show all** lists every one Pi reports.
 */
export const FIRST_RUN_SUBSCRIPTION_ORDER = ['anthropic', 'openai-codex', 'github-copilot']
export const FIRST_RUN_API_KEY_ORDER = ['anthropic', 'openai', 'google', 'openrouter']
/** How many API key providers the dialog suggests before **Show all**. */
export const FIRST_RUN_API_KEY_PROVIDER_LIMIT = 4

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

/** `providers` reordered by `order`, the rest after them in Pi's order. */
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

/** The enabled models of `provider` that can run now. */
export function enabledModelsOf(provider: ProviderInfo, enabledModels: readonly string[]) {
  const enabled = new Set(enabledModels)
  return runnableModels(provider).filter((model) => enabled.has(model.id))
}

/** Connected providers, the one the person most likely meant to use first. */
export function preferredConnectedProviders(providers: readonly ProviderInfo[]) {
  const connected = orderProviders(connectedProviders(providers), FIRST_RUN_SUBSCRIPTION_ORDER)
  return [...connected].sort(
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

/** Whether `provider` matches a search of the full provider list, by name or Pi's id. */
export function providerMatchesSearch(provider: ProviderInfo, search: string) {
  const query = search.trim().toLocaleLowerCase()
  return (
    query.length === 0 ||
    provider.displayName.toLocaleLowerCase().includes(query) ||
    provider.provider.toLocaleLowerCase().includes(query)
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

/**
 * What the Models page turns on as it opens: the starting models of every connected provider
 * that has no enabled model and was not done before.
 */
export function modelsPageStartingModels(
  providers: readonly ProviderInfo[],
  enabledModels: readonly string[],
  done: readonly string[],
) {
  const doneProviders = new Set(done)
  return connectedProviders(providers).flatMap((provider) => {
    if (doneProviders.has(provider.provider)) return []
    if (enabledModelsOf(provider, enabledModels).length > 0) return []
    const models = startingModels(provider)
    return models.length > 0
      ? [{ provider: provider.provider, modelIds: models.map((model) => model.id) }]
      : []
  })
}

/**
 * The model new Sessions start on, as the Models page shows it: the saved default when it is
 * on and can run, otherwise the first enabled model of the most likely provider.
 */
export function shownDefaultModel(
  providers: readonly ProviderInfo[],
  enabledModels: readonly string[],
  selectedModel: string,
) {
  for (const provider of providers) {
    const saved = enabledModelsOf(provider, enabledModels).find(
      (model) => model.id === selectedModel,
    )
    if (saved) return saved
  }
  for (const provider of preferredConnectedProviders(providers)) {
    const [first] = enabledModelsOf(provider, enabledModels)
    if (first) return first
  }
  return null
}

/** Connected providers with no enabled model: the Models page waits for one model each. */
export function providersWithoutModels(
  providers: readonly ProviderInfo[],
  enabledModels: readonly string[],
) {
  return connectedProviders(providers).filter(
    (provider) => enabledModelsOf(provider, enabledModels).length === 0,
  )
}
