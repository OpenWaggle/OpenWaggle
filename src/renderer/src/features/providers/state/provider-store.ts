import { sessionHostFailureHealsByWaiting } from '@shared/domain/session-host-unreachable'
import { SupportedModelId } from '@shared/types/brand'
import type { ProviderCatalogScope, ProviderCredentialState, ProviderInfo } from '@shared/types/llm'
import { generateDisplayName, parseModelRef } from '@shared/types/llm'
import type { Provider, Settings } from '@shared/types/settings'
import { create } from 'zustand'
import type { ProviderRestrictionScope } from '@shared/utils/provider-restriction'
import { catalogModel } from './project-model-selection'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { createRendererLogger } from '@/shared/lib/logger'

const logger = createRendererLogger('provider-store')

/** The model of a Session's latest response, which a gone selection's Runs fall back to. */
export function latestAnsweringModel(
  messages: readonly { readonly role: string; readonly model?: SupportedModelId }[],
) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role === 'assistant' && message.model) return message.model
  }
  return undefined
}

/**
 * Whether a Session can run on `model`: Pi has it and can sign in to its provider. Enabled models
 * only decide what the picker offers. A Session continued from the `pi` CLI keeps its own model,
 * as `pi --resume` does, though the user never enabled it in OpenWaggle. A Session whose model is
 * gone from the catalog, such as a removed virtual model, can still send while the model that
 * answered last is available: the Run falls back to it and says so. Before the catalog has
 * hydrated, the model is left as-is rather than gated during startup.
 */
export function isSelectableModel(
  providerModels: readonly ProviderInfo[],
  model: SupportedModelId | undefined,
  catalogHydrated: boolean,
  lastAnsweringModel?: SupportedModelId,
): model is SupportedModelId {
  if (!model) return false
  if (!catalogHydrated) return true
  const listed = catalogModel(providerModels, model)
  if (listed) return listed.available
  return (
    lastAnsweringModel !== undefined &&
    catalogModel(providerModels, lastAnsweringModel)?.available === true
  )
}

/** Why the live catalog cannot run `model`, as an error to show, or undefined when it can. */
export function modelActionError(
  model: SupportedModelId | undefined,
  lastAnsweringModel?: SupportedModelId,
) {
  if (isModelActionable(model, lastAnsweringModel)) return undefined
  return new Error(modelUnavailableMessage(useProviderStore.getState().providerModels, model))
}

/** Catalog check against the live provider store. */
export function isModelActionable(
  model: SupportedModelId | undefined,
  lastAnsweringModel?: SupportedModelId,
): model is SupportedModelId {
  const state = useProviderStore.getState()
  return isSelectableModel(state.providerModels, model, state.catalogHydrated, lastAnsweringModel)
}

function signInMessage(modelName: string, providerName: string) {
  return `${modelName} needs a sign-in to ${providerName}. Connect ${providerName} in Settings > Connections, or choose another model.`
}

/**
 * Why a Session cannot run on `model`, and what the user can do about it. The startup catalog
 * (`available` scope) lists every provider but only the models that can run, so a signed-out
 * provider's model is missing from it while its provider, with its sign-in state, is listed.
 */
export function modelUnavailableMessage(
  providerModels: readonly ProviderInfo[],
  model: SupportedModelId | undefined,
) {
  if (!model) return 'Select a model before sending.'
  const found = catalogModel(providerModels, model)
  if (found) return signInMessage(found.name, found.providerName)
  const ref = parseModelRef(model)
  const provider = providerModels.find((group) => group.provider === ref?.provider)
  if (ref && provider && !provider.auth.configured) {
    return signInMessage(generateDisplayName(ref.modelId), provider.displayName)
  }
  if (provider) {
    return `${model} is not available from ${provider.displayName}. Choose another model.`
  }
  return `${model} is not available in this project. Add its provider in Settings > Connections, or choose another model.`
}

function dedupeProviderModels(
  provider: Provider,
  models: readonly ProviderInfo['models'][number][],
) {
  const seen = new Set<string>()
  const deduped: ProviderInfo['models'][number][] = []

  for (const model of models) {
    const normalizedId = model.id.trim()
    if (!normalizedId) continue

    if (seen.has(normalizedId)) continue
    seen.add(normalizedId)

    deduped.push({
      id: SupportedModelId(normalizedId),
      modelId: model.modelId,
      name: model.name,
      provider,
      available: model.available,
      availableThinkingLevels: model.availableThinkingLevels,
      ...(model.contextWindow === undefined ? {} : { contextWindow: model.contextWindow }),
      ...(model.virtual ? { virtual: true } : {}),
    })
  }

  return deduped
}

function normalizeProviderGroups(providerModels: readonly ProviderInfo[]) {
  return providerModels.map((group) => ({
    ...group,
    models: dedupeProviderModels(group.provider, group.models),
  }))
}

/** The catalog with `provider` signing in as `state`, as a key write answered. */
function withProviderCredential(
  providerModels: readonly ProviderInfo[],
  provider: Provider,
  state: ProviderCredentialState,
) {
  return providerModels.map((group) =>
    group.provider === provider ? { ...group, auth: { ...group.auth, ...state } } : group,
  )
}

/** Whether the store holds the list a load for `scope` and `projectPath` asked for. */
function holdsCatalog(
  loadedCatalog: ProviderState['loadedCatalog'],
  scope: ProviderCatalogScope,
  projectPath: string | null | undefined,
) {
  return loadedCatalog?.scope === scope && loadedCatalog.projectPath === projectPath
}

/** Settles older catalog loads after a newer one started, so a slow startup load cannot win. */
let latestCatalogLoad = 0

interface ProviderState {
  baseProviderModels: ProviderInfo[]
  providerModels: ProviderInfo[]
  /**
   * Which catalog the store holds and reloads. Startup loads `available`, every provider with only
   * its runnable models, which is all the composer offers; Settings asks for `all` once, and later
   * reloads keep it (renderer-load B14).
   */
  catalogScope: ProviderCatalogScope
  /** True once loadProviderModels settled, even with zero providers — separates "empty" from "not loaded yet". */
  catalogHydrated: boolean
  /**
   * The scope and project of the list the store holds, from its last successful load. A failed
   * load for another scope or project is shown as an error, even over a held list.
   */
  loadedCatalog: {
    readonly scope: ProviderCatalogScope
    readonly projectPath: string | null
  } | null
  isLoading: boolean
  testingProviders: Partial<Record<Provider, boolean>>
  testResults: Partial<Record<Provider, { success: boolean; error?: string } | null>>
  loadError: string | null
  /**
   * The latest load's failure, raw, and how many loads in a row failed; null once one succeeds.
   * `useProviderCatalogRecovery` reads it again after a backoff when waiting can heal it.
   */
  catalogLoadFailure: { readonly error: Error; readonly failures: number } | null
  /** The opened project's own settings-file restriction scope, refreshed on project open. */
  projectProviderOverride: ProviderRestrictionScope | undefined
  setProjectProviderOverride: (override: ProviderRestrictionScope | undefined) => void
  /** The opened project's shared default model (ADR 0074), refreshed on project open. */
  projectSharedDefaultModel: string | undefined
  setProjectSharedDefaultModel: (model: string | undefined) => void

  /**
   * Loads the Pi catalog for the settings' project. It never changes a default model. A reload
   * the user did not ask for (`keepError`) leaves the error shown until it settles, so the alert
   * does not leave and come back with each automatic retry.
   */
  loadProviderModels: (
    settingsSnapshot?: Settings,
    options?: { readonly keepError?: boolean },
  ) => Promise<void>
  /** Loads every provider's full model list unless the store already holds it. */
  ensureFullProviderCatalog: () => Promise<void>
  updateApiKey: (provider: Provider, apiKey: string) => Promise<void>
  testApiKey: (provider: Provider, apiKey: string) => Promise<boolean>
  clearTestResult: (provider: Provider) => void
}

export const useProviderStore = create<ProviderState>((set, get) => ({
  baseProviderModels: [],
  providerModels: [],
  catalogScope: 'available',
  catalogHydrated: false,
  loadedCatalog: null,
  isLoading: false,
  testingProviders: {},
  testResults: {},
  loadError: null,
  catalogLoadFailure: null,
  projectProviderOverride: undefined,
  projectSharedDefaultModel: undefined,

  setProjectProviderOverride: (override) => set({ projectProviderOverride: override }),
  setProjectSharedDefaultModel: (model) => set({ projectSharedDefaultModel: model }),

  async loadProviderModels(
    settingsSnapshot?: Settings,
    options?: { readonly keepError?: boolean },
  ) {
    latestCatalogLoad += 1
    const load = latestCatalogLoad
    const scope = get().catalogScope
    let projectPath: string | null | undefined
    set(options?.keepError ? { isLoading: true } : { isLoading: true, loadError: null })
    try {
      const currentSettings = settingsSnapshot ?? (await api.getSettings())
      projectPath = currentSettings.projectPath
      const baseProviderModels = normalizeProviderGroups(
        await api.getProviderModels(currentSettings.projectPath, scope),
      )
      // A newer load (another project, or Settings asking for the full catalog) replaces this one.
      if (load !== latestCatalogLoad) return
      // The composer shows the default this catalog lets run (useNewSessionDefaultModel); the
      // load itself never rewrites a deliberate default (ADR 0074).
      set({
        baseProviderModels,
        providerModels: baseProviderModels,
        loadError: null,
        catalogLoadFailure: null,
        catalogHydrated: true,
        loadedCatalog: { scope, projectPath },
      })
    } catch (error) {
      if (load !== latestCatalogLoad) return
      const message = error instanceof Error ? error.message : String(error)
      logger.error('Failed to load provider models', { message })
      const failures = (get().catalogLoadFailure?.failures ?? 0) + 1
      const failure = error instanceof Error ? error : new Error(message)
      set({ catalogLoadFailure: { error: failure, failures } })
      // A Host that is stopping refuses the catalog but not a key write (ADR 0079): the list it
      // showed stays, with the write's answer in its row, rather than an error in its place. Only
      // when it is the list this load asked for: the startup list in place of every provider, or
      // another project's list, still says the load failed.
      if (
        sessionHostFailureHealsByWaiting(message) &&
        holdsCatalog(get().loadedCatalog, scope, projectPath)
      ) {
        set({ catalogHydrated: true, loadError: null })
        return
      }
      // The Host's reason, without the transport text Electron puts in front of it.
      set({ loadError: ipcFailureMessage(error, message), catalogHydrated: true })
    } finally {
      if (load === latestCatalogLoad) set({ isLoading: false })
    }
  },

  async ensureFullProviderCatalog() {
    const state = get()
    if (state.loadedCatalog?.scope === 'all' && state.loadError === null) return
    set({ catalogScope: 'all' })
    await get().loadProviderModels()
  },

  async updateApiKey(provider: Provider, apiKey: string) {
    const normalizedApiKey = apiKey.trim()
    const state = await api.setProviderApiKey(provider, normalizedApiKey)
    // The row shows the write at once, even when the catalog cannot be read again yet.
    set((current) => ({
      baseProviderModels: withProviderCredential(current.baseProviderModels, provider, state),
      providerModels: withProviderCredential(current.providerModels, provider, state),
    }))
    await useProviderStore.getState().loadProviderModels()
  },

  async testApiKey(provider: Provider, apiKey: string) {
    set((state) => ({
      testingProviders: { ...state.testingProviders, [provider]: true },
    }))
    try {
      const currentSettings = await api.getSettings()
      const result = await api.testApiKey(provider, apiKey, currentSettings.projectPath)
      set((state) => ({
        testResults: { ...state.testResults, [provider]: result },
        testingProviders: { ...state.testingProviders, [provider]: false },
      }))
      return result.success
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      logger.error('Failed to test provider API key', { provider, message })
      set((state) => ({
        testResults: {
          ...state.testResults,
          [provider]: { success: false, error: 'Unexpected error — check the console' },
        },
        testingProviders: { ...state.testingProviders, [provider]: false },
      }))
      return false
    }
  },

  clearTestResult(provider: Provider) {
    set((state) => ({
      testResults: { ...state.testResults, [provider]: null },
    }))
  },
}))
