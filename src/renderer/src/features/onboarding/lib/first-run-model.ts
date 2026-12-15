import type { ModelDisplayInfo, ProviderAuthSource, ProviderInfo } from '@shared/types/llm'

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

/** Model ids of a small, cheap or non-chat tier, offered only when a provider has nothing else. */
const LESSER_TIER =
  /(?:^|[-_.:/])(?:mini|nano|lite|haiku|small|tiny|embed\w*|preview)(?:$|[-_.:/])/iu
/** A dated snapshot (`claude-sonnet-4-5-20250929`); its alias names the same model. */
const DATED_SNAPSHOT = /-\d{8}$/u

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

/** A lesser tier ranks below every full-size model, dated or not. */
const LESSER_TIER_RANK = 2
const DATED_SNAPSHOT_RANK = 1

function modelRank(model: ModelDisplayInfo) {
  return (
    (LESSER_TIER.test(model.modelId) ? LESSER_TIER_RANK : 0) +
    (DATED_SNAPSHOT.test(model.modelId) ? DATED_SNAPSHOT_RANK : 0)
  )
}

/**
 * The model the dialog enables for a provider: an available, physical model, preferring a
 * full-size tier and an alias over a dated snapshot, then the newest name. The person can change
 * it in the model picker at any time.
 */
export function recommendedModel(provider: ProviderInfo) {
  const runnable = provider.models.filter((model) => model.available && model.virtual !== true)
  const [best] = [...runnable].sort(
    (left, right) =>
      modelRank(left) - modelRank(right) ||
      right.modelId.localeCompare(left.modelId, 'en', { numeric: true }),
  )
  return best ?? null
}

/** The provider whose model the dialog enables: the one the person most likely meant to use. */
export function preferredConnectedProvider(providers: readonly ProviderInfo[]) {
  const connected = orderProviders(connectedProviders(providers), FIRST_RUN_SUBSCRIPTION_ORDER)
  const [first] = [...connected].sort(
    (left, right) =>
      orderIndex(SOURCE_PREFERENCE, left.auth.source) -
      orderIndex(SOURCE_PREFERENCE, right.auth.source),
  )
  return first ?? null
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
