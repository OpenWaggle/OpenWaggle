import type { CredentialInfo } from '@earendil-works/pi-ai'
import {
  type AgentSessionServices,
  type ExtensionFactory,
  getAgentDir,
  type InlineExtension,
  type ModelRuntime,
} from '@earendil-works/pi-coding-agent'
import { createModelRef } from '@shared/types/llm'
import { normalizeModelInputLimits } from '@shared/utils/attachment-limits'
import { withNpmCompatibleProcessEnv } from '../../env'
import { createLogger } from '../../logger'
import { LEGACY_PI_MCP_ADAPTER_PACKAGE_SOURCES } from '../../migrations/legacy-pi-mcp-adapter'
import {
  currentOpenWagglePiAppSettings,
  refreshPiUserAppSettings,
} from './openwaggle-pi-app-settings'
import { OPENWAGGLE_EXCLUDED_PI_NPM_PACKAGE_NAMES } from './openwaggle-pi-package-policy'
import {
  createOpenWaggleGlobalPiSettingsManager,
  createOpenWagglePiSettingsManager,
} from './openwaggle-pi-settings-storage'
import { registerPiBundledBedrockProvider } from './pi-bundled-bedrock'
import { piDefaultModels } from './pi-default-models'
import { findPiToolCapableModel } from './pi-model-reference'
import {
  createOpenWaggleGlobalPiResourceLoaderOptions,
  createOpenWagglePiResourceLoaderOptions,
  type PiRuntimeServicesOptions,
} from './pi-provider-resources'
import { getPiModelAvailableThinkingLevels } from './pi-provider-thinking'
import { getPiRuntimeExtensionLoadErrors } from './pi-runtime-extension-load-errors'
import {
  createSettledAgentSessionServices,
  piProviderAvailabilitySettled,
} from './pi-settled-session-services'
import { isPiVirtualModel } from './pi-virtual-models'
import { ensurePiVisualizeSkill } from './pi-visualize-skill'
import { installOpenWaggleProviderAttribution } from './provider-attribution'
import { webSearchRuntime } from './web-access/web-search-runtime'

export { findPiToolCapableModel } from './pi-model-reference'
export { getPiModelAvailableThinkingLevels } from './pi-provider-thinking'

const logger = createLogger('pi-provider-catalog')

import type {
  PiProjectModelRuntime,
  ProviderCatalogSnapshot,
  ProviderModelRecord,
} from './pi-provider-catalog-types'

export type { PiModel, PiProjectModelRuntime } from './pi-provider-catalog-types'
export function getPiAgentDir() {
  return getAgentDir()
}

export async function resolvePiVisualizeSkillPaths(
  agentDir: string,
  install = ensurePiVisualizeSkill,
) {
  try {
    return [await install(agentDir)]
  } catch (error) {
    logger.warn('Visualize skill installation failed; continuing without built-in authoring', {
      agentDir,
      error: error instanceof Error ? error.message : String(error),
    })
    return []
  }
}

function listPiProviderModelsFromRuntime(modelRuntime: ModelRuntime) {
  const availableRefs = new Set(
    modelRuntime.getAvailableSnapshot().map((model) => createModelRef(model.provider, model.id)),
  )

  return modelRuntime.getModels().map((model) => {
    const inputLimits = normalizeModelInputLimits(model.inputLimits)
    return {
      ref: createModelRef(model.provider, model.id),
      provider: model.provider,
      id: model.id,
      name: model.name,
      available: availableRefs.has(createModelRef(model.provider, model.id)),
      reasoning: model.reasoning,
      availableThinkingLevels: getPiModelAvailableThinkingLevels(model),
      input: [...model.input],
      ...(inputLimits === undefined ? {} : { inputLimits }),
      contextWindow: model.contextWindow,
      maxTokens: model.maxTokens,
      api: model.api,
      virtual: isPiVirtualModel(model),
    }
  })
}

function listPiProvidersFromModels(models: readonly ProviderModelRecord[]) {
  const modelsByProvider = new Map<string, ProviderModelRecord[]>()

  for (const model of models) {
    const models = modelsByProvider.get(model.provider)
    if (models) {
      models.push(model)
      continue
    }
    modelsByProvider.set(model.provider, [model])
  }

  return [...modelsByProvider.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([provider, models]) => ({
      provider,
      models: [...models].sort((left, right) => left.name.localeCompare(right.name)),
    }))
}

async function buildAuthCredentialMap(modelRuntime: ModelRuntime) {
  const credentials = new Map<string, CredentialInfo>()
  for (const credential of await modelRuntime.listCredentials()) {
    credentials.set(credential.providerId, credential)
  }
  return credentials
}

function buildConfiguredAuthProviderSet(modelRuntime: ModelRuntime) {
  const providers = new Set<string>()
  for (const provider of modelRuntime.getProviders()) {
    if (modelRuntime.getProviderAuthStatus(provider.id).configured) {
      providers.add(provider.id)
    }
  }
  return providers
}

function buildOAuthProviderSet(modelRuntime: ModelRuntime) {
  const providers = new Set<string>()
  for (const provider of modelRuntime.getProviders()) {
    if (provider.auth.oauth !== undefined) {
      providers.add(provider.id)
    }
  }
  return providers
}

function buildApiKeyProviderSet(modelRuntime: ModelRuntime) {
  const providers = new Set<string>()
  for (const provider of modelRuntime.getProviders()) {
    if (provider.auth.apiKey !== undefined) {
      providers.add(provider.id)
    }
  }
  return providers
}

function buildProviderNameMap(modelRuntime: ModelRuntime) {
  return new Map(modelRuntime.getProviders().map((provider) => [provider.id, provider.name]))
}

export async function createPiProviderCatalogSnapshotFromServices(services: AgentSessionServices) {
  const { modelRuntime } = services
  const configuredAuthProviders = buildConfiguredAuthProviderSet(modelRuntime)
  const snapshot: ProviderCatalogSnapshot = {
    availabilitySettled: piProviderAvailabilitySettled(services),
    providers: listPiProvidersFromModels(listPiProviderModelsFromRuntime(modelRuntime)),
    providerNames: buildProviderNameMap(modelRuntime),
    apiKeyProviders: buildApiKeyProviderSet(modelRuntime),
    oauthProviders: buildOAuthProviderSet(modelRuntime),
    credentials: await buildAuthCredentialMap(modelRuntime),
    configuredAuthProviders,
    defaultModels: await piDefaultModels(modelRuntime, services.cwd, configuredAuthProviders),
    extensionLoadErrors: getPiRuntimeExtensionLoadErrors(services),
  }
  return snapshot
}

export async function createPiRuntimeServices(
  projectPath: string,
  options: PiRuntimeServicesOptions = {},
) {
  const agentDir = getPiAgentDir()
  const visualizeSkillPaths = await resolvePiVisualizeSkillPaths(agentDir)
  // Enforce the bundled-Bedrock override at the ModelRuntime construction
  // chokepoint, not only at runtime module load, so a future main entrypoint
  // that builds a runtime without importing runtime.ts cannot silently
  // reintroduce the packaged-only "Cannot find module bedrock-converse-stream"
  // failure. Idempotent, so this is free.
  registerPiBundledBedrockProvider()
  installOpenWaggleProviderAttribution()
  if (options.appSettings === undefined) await refreshPiUserAppSettings()
  const settingsManager = createOpenWagglePiSettingsManager(projectPath, {
    ...(options.compactionThresholdPercent !== undefined
      ? { compactionThresholdPercent: options.compactionThresholdPercent }
      : {}),
    enabledOpenWaggleExtensionPackagePaths: options.enabledOpenWaggleExtensionPackagePaths ?? [],
    enabledOpenWaggleExtensionResourceRoots: options.enabledOpenWaggleExtensionResourceRoots ?? [],
    excludedGlobalPackageSources: LEGACY_PI_MCP_ADAPTER_PACKAGE_SOURCES,
    excludedProjectPackageSources: LEGACY_PI_MCP_ADAPTER_PACKAGE_SOURCES,
    runtimeExcludedNpmPackageNames: OPENWAGGLE_EXCLUDED_PI_NPM_PACKAGE_NAMES,
    appSettings: options.appSettings ?? currentOpenWagglePiAppSettings(),
  })
  const resourceLoaderOptions = await createOpenWagglePiResourceLoaderOptions(
    projectPath,
    options,
    settingsManager,
    visualizeSkillPaths,
  )
  return await withNpmCompatibleProcessEnv(() =>
    createSettledAgentSessionServices({
      cwd: projectPath,
      agentDir,
      settingsManager,
      resourceLoaderOptions,
    }),
  )
}

async function createPiGlobalProviderCatalogServices() {
  const agentDir = getPiAgentDir()
  registerPiBundledBedrockProvider()
  installOpenWaggleProviderAttribution()
  const settingsManager = createOpenWaggleGlobalPiSettingsManager({
    excludedGlobalPackageSources: LEGACY_PI_MCP_ADAPTER_PACKAGE_SOURCES,
    runtimeExcludedNpmPackageNames: OPENWAGGLE_EXCLUDED_PI_NPM_PACKAGE_NAMES,
  })
  return await withNpmCompatibleProcessEnv(() =>
    createSettledAgentSessionServices({
      cwd: agentDir,
      agentDir,
      settingsManager,
      resourceLoaderOptions: createOpenWaggleGlobalPiResourceLoaderOptions(),
    }),
  )
}

export async function createPiProviderCatalogSnapshot(
  projectPath?: string | null,
  options: Pick<
    PiRuntimeServicesOptions,
    'enabledOpenWaggleExtensionPackagePaths' | 'enabledOpenWaggleExtensionResourceRoots'
  > = {},
) {
  const normalizedProjectPath = projectPath?.trim()
  const services = normalizedProjectPath
    ? await createPiRuntimeServices(normalizedProjectPath, {
        enabledOpenWaggleExtensionPackagePaths:
          options.enabledOpenWaggleExtensionPackagePaths ?? [],
        enabledOpenWaggleExtensionResourceRoots:
          options.enabledOpenWaggleExtensionResourceRoots ?? [],
      })
    : await createPiGlobalProviderCatalogServices()
  return await createPiProviderCatalogSnapshotFromServices(services)
}

function fallbackModel(
  modelRuntime: PiProjectModelRuntime['services']['modelRuntime'],
  input: { readonly modelReference: string; readonly fallbackModelReference?: string },
) {
  if (!input.fallbackModelReference) return undefined
  const model = findPiToolCapableModel(modelRuntime, input.fallbackModelReference)
  if (!model) return undefined
  // Pi's own wording when it resumes a session whose model is gone.
  const modelFallbackMessage = `Could not restore model ${input.modelReference} (model no longer exists). Using ${model.provider}/${model.id}.`
  logger.warn(modelFallbackMessage)
  return { model, modelFallbackMessage }
}

export async function createPiProjectModelRuntime(input: {
  readonly projectPath: string
  readonly modelReference: string
  /** Used when `modelReference` no longer resolves, such as a removed virtual model. */
  readonly fallbackModelReference?: string
  readonly compactionThresholdPercent?: number
  readonly skillToggles?: Readonly<Record<string, boolean>>
  readonly skillAllowlist?: readonly string[]
  readonly enabledOpenWaggleExtensionPackagePaths?: readonly string[]
  readonly enabledOpenWaggleExtensionResourceRoots?: PiRuntimeServicesOptions['enabledOpenWaggleExtensionResourceRoots']
  readonly extensionFactories?: readonly InlineExtension[]
  readonly trustedExtensionFactories?: readonly ExtensionFactory[]
  readonly systemPromptAppendices?: readonly string[]
  readonly visualizationDirectory?: string
  readonly chat?: PiRuntimeServicesOptions['chat']
}) {
  const services = await createPiRuntimeServices(input.projectPath, {
    webAccess: webSearchRuntime().enabled,
    ...(input.compactionThresholdPercent !== undefined
      ? { compactionThresholdPercent: input.compactionThresholdPercent }
      : {}),
    ...(input.skillToggles ? { skillToggles: input.skillToggles } : {}),
    ...(input.skillAllowlist ? { skillAllowlist: input.skillAllowlist } : {}),
    ...(input.enabledOpenWaggleExtensionPackagePaths
      ? { enabledOpenWaggleExtensionPackagePaths: input.enabledOpenWaggleExtensionPackagePaths }
      : {}),
    ...(input.enabledOpenWaggleExtensionResourceRoots
      ? { enabledOpenWaggleExtensionResourceRoots: input.enabledOpenWaggleExtensionResourceRoots }
      : {}),
    ...(input.extensionFactories ? { extensionFactories: input.extensionFactories } : {}),
    ...(input.trustedExtensionFactories
      ? { trustedExtensionFactories: input.trustedExtensionFactories }
      : {}),
    ...(input.systemPromptAppendices
      ? { systemPromptAppendices: input.systemPromptAppendices }
      : {}),
    ...(input.visualizationDirectory
      ? { visualizationDirectory: input.visualizationDirectory }
      : {}),
    ...(input.chat ? { chat: input.chat } : {}),
  })
  const selected = findPiToolCapableModel(services.modelRuntime, input.modelReference)
  if (selected) return { model: selected, services }
  const fallback = fallbackModel(services.modelRuntime, input)
  if (!fallback) {
    throw new Error(`Pi model registry could not resolve model ${input.modelReference}`)
  }
  return { model: fallback.model, services, modelFallbackMessage: fallback.modelFallbackMessage }
}
