import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { ProviderApiKeyAuthSource, ProviderAuthSource } from '@shared/types/llm'
import { Layer } from 'effect'
import * as Effect from 'effect/Effect'
import { ProviderLookupError } from '../../errors'
import { ExtensionLifecycleRepository } from '../../ports/extension-lifecycle-repository'
import { ExtensionManagerService } from '../../ports/extension-manager-service'
import { ExtensionProjectOverridesRepository } from '../../ports/extension-project-overrides-repository'
import { type ProviderModelCapabilities, ProviderService } from '../../ports/provider-service'
import type { OpenWagglePiExtensionSelectionServices } from './openwaggle-pi-extension-selection'
import { loadWithProjectExtensions } from './pi-project-runtime-load'
import { createPiProviderCatalogSnapshot, getPiAgentDir } from './pi-provider-catalog'

function toDisplayName(id: string) {
  return id
    .split(/[-_]/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

function toModelCapabilities(model: {
  readonly ref: string
  readonly id: string
  readonly name: string
  readonly available: boolean
  readonly reasoning: boolean
  readonly availableThinkingLevels: ProviderModelCapabilities['availableThinkingLevels']
  readonly input: readonly ('text' | 'image')[]
  readonly contextWindow: number
  readonly maxTokens: number
  readonly virtual?: boolean
}) {
  return {
    id: model.ref,
    modelId: model.id,
    name: model.name,
    available: model.available,
    reasoning: model.reasoning,
    availableThinkingLevels: model.availableThinkingLevels,
    input: [...model.input],
    contextWindow: model.contextWindow,
    maxTokens: model.maxTokens,
    ...(model.virtual ? { virtual: true } : {}),
  }
}

function getPiProviderDisplayName(providerId: string, providerNames: ReadonlyMap<string, string>) {
  return providerNames.get(providerId) ?? toDisplayName(providerId)
}

export function supportsPiApiKeyAuthProvider(
  providerId: string,
  apiKeySource: ProviderApiKeyAuthSource,
  apiKeyProviders: ReadonlySet<string>,
) {
  return apiKeySource !== 'none' || apiKeyProviders.has(providerId)
}

function toCapabilities(provider: {
  readonly provider: string
  readonly models: readonly Parameters<typeof toModelCapabilities>[0][]
  readonly providerNames: ReadonlyMap<string, string>
  readonly apiKeyProviders: ReadonlySet<string>
  readonly oauthProviders: ReadonlySet<string>
  readonly credentials: ReadonlyMap<string, { readonly type: string }>
  readonly configuredAuthProviders: ReadonlySet<string>
}) {
  const credential = provider.credentials.get(provider.provider)
  const hasConfiguredAuth = provider.configuredAuthProviders.has(provider.provider)
  const source = getProviderAuthSource(credential?.type, hasConfiguredAuth)
  const apiKeySource = getProviderApiKeyAuthSource(credential?.type, hasConfiguredAuth)
  return {
    id: provider.provider,
    displayName: getPiProviderDisplayName(provider.provider, provider.providerNames),
    auth: {
      configured: source !== 'none',
      source,
      apiKeyConfigured: apiKeySource !== 'none',
      apiKeySource,
      oauthConnected: credential?.type === 'oauth',
      supportsApiKey: supportsPiApiKeyAuthProvider(
        provider.provider,
        apiKeySource,
        provider.apiKeyProviders,
      ),
      supportsOAuth: provider.oauthProviders.has(provider.provider),
    },
    models: provider.models.map(toModelCapabilities),
    testModel: provider.models[0]?.id ?? '',
  }
}

function getProviderAuthSource(credentialType: string | undefined, hasConfiguredAuth: boolean) {
  if (credentialType === 'api_key') return 'api-key' as const
  if (credentialType === 'oauth') return 'oauth' as const
  const source: ProviderAuthSource = hasConfiguredAuth
    ? ('environment-or-custom' as const)
    : ('none' as const)
  return source
}

function getProviderApiKeyAuthSource(
  credentialType: string | undefined,
  hasConfiguredAuth: boolean,
) {
  if (credentialType === 'api_key') return 'api-key' as const
  if (credentialType) return 'none' as const
  return hasConfiguredAuth ? ('environment-or-custom' as const) : ('none' as const)
}

/**
 * How long a project's provider catalog is reused. Building one builds a whole Pi runtime
 * (35-120 ms), and every unnamed Session start reads one to check its default model (ADR 0074).
 */
export const PROVIDER_CATALOG_CACHE_TTL_MS = 10_000

/**
 * The files whose change can change which providers and models Pi lists or reports available:
 * sign-ins and custom models in Pi's agent directory, and Pi's and OpenWaggle's settings (packages,
 * extensions) globally and in the project. A sign-in in the desktop window or the `pi` CLI writes
 * `auth.json`, so it reaches the Host's next read at once.
 */
function catalogSourceFiles(agentDir: string, projectPath: string | null | undefined) {
  const global = ['auth.json', 'models.json', 'settings.json'].map((file) => join(agentDir, file))
  if (!projectPath) return global
  return [
    ...global,
    join(projectPath, '.pi', 'settings.json'),
    join(projectPath, '.openwaggle', 'settings.json'),
  ]
}

async function fileStamp(filePath: string) {
  try {
    const { mtimeMs, size } = await stat(filePath)
    return `${mtimeMs}:${size}`
  } catch {
    return null
  }
}

/**
 * Reuses a project's provider catalog for a short while. A read is keyed by the project, the
 * OpenWaggle extensions it runs and the state of the files Pi builds the catalog from, so a sign-in
 * or a changed extension selection reads it again at once; anything else is at most
 * `PROVIDER_CATALOG_CACHE_TTL_MS` old. Concurrent reads share one load; a failed load is not kept,
 * nor one `keep` refuses, such as a catalog read before Pi's provider availability settled (#603).
 */
export function createProviderCatalogCache<Catalog>(options: {
  readonly agentDir: string
  readonly now?: () => number
  readonly keep?: (catalog: Catalog) => boolean
}) {
  const now = options.now ?? Date.now
  const entries = new Map<
    string,
    { readonly expiresAt: number; readonly catalog: Promise<Catalog> }
  >()
  return {
    async read(
      projectPath: string | null | undefined,
      extensions: unknown,
      load: () => Promise<Catalog>,
    ) {
      const stamps = await Promise.all(
        catalogSourceFiles(options.agentDir, projectPath).map(fileStamp),
      )
      const key = JSON.stringify([projectPath ?? null, extensions, stamps])
      const time = now()
      for (const [entryKey, entry] of entries) if (entry.expiresAt <= time) entries.delete(entryKey)
      const cached = entries.get(key)
      if (cached) return cached.catalog
      const catalog = load()
      entries.set(key, { expiresAt: time + PROVIDER_CATALOG_CACHE_TTL_MS, catalog })
      const forget = () => {
        if (entries.get(key)?.catalog === catalog) entries.delete(key)
      }
      catalog.then((loaded) => {
        if (options.keep && !options.keep(loaded)) forget()
      }, forget)
      return catalog
    },
  }
}

type ProviderCatalogCache = ReturnType<
  typeof createProviderCatalogCache<Awaited<ReturnType<typeof createPiProviderCatalogSnapshot>>>
>

function createProjectProviderCatalogSnapshot(
  projectPath: string | null | undefined,
  extensionSelectionServices: OpenWagglePiExtensionSelectionServices,
  cache: ProviderCatalogCache,
) {
  return loadWithProjectExtensions({
    projectPath,
    extensionSelectionServices,
    operation: 'Pi provider catalog',
    load: (options) =>
      cache.read(projectPath, options, () => createPiProviderCatalogSnapshot(projectPath, options)),
    loadErrors: (snapshot) => snapshot.extensionLoadErrors,
  })
}

export const ProviderServiceLive = Layer.effect(
  ProviderService,
  Effect.gen(function* () {
    const extensionSelectionServices = {
      manager: yield* ExtensionManagerService,
      lifecycleRepository: yield* ExtensionLifecycleRepository,
      projectOverridesRepository: yield* ExtensionProjectOverridesRepository,
    } satisfies OpenWagglePiExtensionSelectionServices
    // Every unnamed Session start reads the project's catalog to check its default (ADR 0074).
    const cache: ProviderCatalogCache = createProviderCatalogCache({
      agentDir: getPiAgentDir(),
      // A catalog read before Pi's provider availability settled may show providers signed out.
      keep: (snapshot) => snapshot.availabilitySettled,
    })

    return ProviderService.of({
      get: (providerId, projectPath) =>
        Effect.gen(function* () {
          const snapshot = yield* createProjectProviderCatalogSnapshot(
            projectPath,
            extensionSelectionServices,
            cache,
          )
          return snapshot.providers
            .map((provider) =>
              toCapabilities({
                ...provider,
                providerNames: snapshot.providerNames,
                apiKeyProviders: snapshot.apiKeyProviders,
                oauthProviders: snapshot.oauthProviders,
                credentials: snapshot.credentials,
                configuredAuthProviders: snapshot.configuredAuthProviders,
              }),
            )
            .find((provider) => provider.id === providerId)
        }),

      getAll: (projectPath) =>
        Effect.gen(function* () {
          const snapshot = yield* createProjectProviderCatalogSnapshot(
            projectPath,
            extensionSelectionServices,
            cache,
          )
          return snapshot.providers.map((provider) =>
            toCapabilities({
              ...provider,
              providerNames: snapshot.providerNames,
              apiKeyProviders: snapshot.apiKeyProviders,
              oauthProviders: snapshot.oauthProviders,
              credentials: snapshot.credentials,
              configuredAuthProviders: snapshot.configuredAuthProviders,
            }),
          )
        }),

      getProviderForModel: (modelId, projectPath) =>
        Effect.gen(function* () {
          const snapshot = yield* createProjectProviderCatalogSnapshot(
            projectPath,
            extensionSelectionServices,
            cache,
          )
          const provider = snapshot.providers.find((candidate) =>
            candidate.models.some((model) => model.ref === modelId),
          )
          return provider
            ? toCapabilities({
                ...provider,
                providerNames: snapshot.providerNames,
                apiKeyProviders: snapshot.apiKeyProviders,
                oauthProviders: snapshot.oauthProviders,
                credentials: snapshot.credentials,
                configuredAuthProviders: snapshot.configuredAuthProviders,
              })
            : undefined
        }).pipe(
          Effect.flatMap((provider) =>
            provider ? Effect.succeed(provider) : Effect.fail(new ProviderLookupError({ modelId })),
          ),
        ),

      isKnownModel: (modelId, projectPath) =>
        Effect.gen(function* () {
          const snapshot = yield* createProjectProviderCatalogSnapshot(
            projectPath,
            extensionSelectionServices,
            cache,
          )
          return snapshot.providers.some((provider) =>
            provider.models.some((model) => model.ref === modelId),
          )
        }),
    })
  }),
)
