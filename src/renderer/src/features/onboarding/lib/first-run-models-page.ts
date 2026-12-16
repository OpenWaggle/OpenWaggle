import type { ProviderInfo } from '@shared/types/llm'
import type { FirstRunRule } from './first-run-host'

/*
 * What only the dialog's Models page asks of the model rule. Lazy code only, so the rule comes in
 * as a value from the first load (FIRST_RUN_HOST), not as an import.
 */

/** The enabled models of `provider` that can run now. */
export function enabledModelsOf(
  rule: FirstRunRule,
  provider: ProviderInfo,
  enabledModels: readonly string[],
) {
  const enabled = new Set(enabledModels)
  return rule.runnableModels(provider).filter((model) => enabled.has(model.id))
}

/**
 * What the Models page turns on as it opens: the starting models of every connected provider
 * that has no enabled model and was not done before.
 */
export function modelsPageStartingModels(
  rule: FirstRunRule,
  providers: readonly ProviderInfo[],
  enabledModels: readonly string[],
  done: readonly string[],
) {
  const doneProviders = new Set(done)
  return rule.connectedProviders(providers).flatMap((provider) => {
    if (doneProviders.has(provider.provider)) return []
    if (enabledModelsOf(rule, provider, enabledModels).length > 0) return []
    const models = rule.startingModels(provider)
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
  rule: FirstRunRule,
  providers: readonly ProviderInfo[],
  enabledModels: readonly string[],
  selectedModel: string,
) {
  for (const provider of providers) {
    const saved = enabledModelsOf(rule, provider, enabledModels).find(
      (model) => model.id === selectedModel,
    )
    if (saved) return saved
  }
  for (const provider of rule.preferredConnectedProviders(providers)) {
    const [first] = enabledModelsOf(rule, provider, enabledModels)
    if (first) return first
  }
  return null
}

/** Connected providers with no enabled model: the Models page waits for one model each. */
export function providersWithoutModels(
  rule: FirstRunRule,
  providers: readonly ProviderInfo[],
  enabledModels: readonly string[],
) {
  return rule
    .connectedProviders(providers)
    .filter((provider) => enabledModelsOf(rule, provider, enabledModels).length === 0)
}
