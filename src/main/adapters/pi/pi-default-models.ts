import {
  createAgentSession,
  DefaultResourceLoader,
  type ModelRuntime,
  SessionManager,
  SettingsManager,
} from '@earendil-works/pi-coding-agent'
import { createLogger } from '../../logger'
import type { PiModel } from './pi-provider-catalog-types'
import { isPiVirtualModel } from './pi-virtual-models'

const logger = createLogger('pi-default-models')

/**
 * Pi's own default model of each provider: the one the `pi` CLI starts a new session on after a
 * sign-in (`defaultModelPerProvider` in Pi's model resolver). Pi does not export that table, but
 * its public `createAgentSession` uses it when no model is given and no default is saved: it
 * starts on the default of the first provider it can run. So each provider is asked alone, in a
 * Session that is created in memory and never runs: a runtime that reports only that provider
 * signed in, with no saved settings, no extensions and no files written.
 *
 * A provider Pi has no default for gets its first model instead, which looks the same; asking a
 * second time with the models in reverse order tells them apart. Only a model both answers agree
 * on is Pi's default, and a provider with one model has none it can tell
 * (docs/specs/first-run-onboarding.md).
 */

/** Pi's answers never change for the same Pi build and models, so each is asked once. */
const answers = new Map<string, Promise<string | undefined>>()

/** A runtime that reports `models` as the only ones that can run, and only `provider` signed in. */
function runtimeWithOnly(runtime: ModelRuntime, provider: string, models: readonly PiModel[]) {
  return new Proxy(runtime, {
    get(target, key) {
      if (key === 'getAvailableSnapshot') return () => models
      if (key === 'hasConfiguredAuth') return (id: string) => id === provider
      const value: unknown = Reflect.get(target, key, target)
      if (typeof value !== 'function') return value
      const bound: unknown = value.bind(target)
      return bound
    },
  })
}

async function piStartingModel(
  runtime: ModelRuntime,
  cwd: string,
  provider: string,
  models: readonly PiModel[],
) {
  const settingsManager = SettingsManager.inMemory()
  const { session } = await createAgentSession({
    cwd,
    agentDir: cwd,
    modelRuntime: runtimeWithOnly(runtime, provider, models),
    settingsManager,
    resourceLoader: new DefaultResourceLoader({
      cwd,
      agentDir: cwd,
      settingsManager,
      noExtensions: true,
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      noContextFiles: true,
    }),
    sessionManager: SessionManager.inMemory(cwd),
    noTools: 'all',
  })
  try {
    return session.model?.provider === provider ? session.model.id : undefined
  } finally {
    session.dispose()
  }
}

/** A failed probe is not kept, so the next catalog read asks again. */
async function askPi(
  runtime: ModelRuntime,
  cwd: string,
  provider: string,
  models: readonly PiModel[],
  key: string,
) {
  try {
    // One model is the answer either way, so it cannot tell a default from a first model.
    if (models.length === 1) return undefined
    const first = await piStartingModel(runtime, cwd, provider, models)
    const reversed = await piStartingModel(runtime, cwd, provider, [...models].reverse())
    return first === reversed ? first : undefined
  } catch (error) {
    logger.warn("Could not read Pi's default model", { provider, error: String(error) })
    answers.delete(key)
    return undefined
  }
}

/** Pi's default model id of each of `providers` that has one, among the models Pi lists. */
export async function piDefaultModels(
  runtime: ModelRuntime,
  cwd: string,
  providers: Iterable<string>,
) {
  const all = runtime.getModels()
  const asked = [...providers].map(async (provider) => {
    const models = all.filter((model) => model.provider === provider && !isPiVirtualModel(model))
    if (models.length === 0) return [provider, undefined] as const
    const key = JSON.stringify([provider, models.map((model) => model.id)])
    const answer = answers.get(key) ?? askPi(runtime, cwd, provider, models, key)
    answers.set(key, answer)
    return [provider, await answer] as const
  })
  const defaults = new Map<string, string>()
  for (const [provider, modelId] of await Promise.all(asked)) {
    if (modelId !== undefined) defaults.set(provider, modelId)
  }
  return defaults
}
