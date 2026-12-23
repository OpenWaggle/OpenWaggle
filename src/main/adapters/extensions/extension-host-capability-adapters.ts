import type {
  ExtensionEmbeddingsAvailableInfo,
  ExtensionEmbeddingsAvailableResult,
  ExtensionEmbeddingsUnavailable,
} from '@openwaggle/extension-sdk'
import { matchBy } from '@diegogbrisa/ts-match'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import {
  ExtensionEmbeddingsHost,
  type ExtensionEmbeddingsHostShape,
  ExtensionMemoryProviderRegistry,
  type ExtensionMemoryProviderChangeEvent,
  type ExtensionMemoryProviderRegistryShape,
  extensionMemoryProviderKey,
  type RegisteredExtensionMemoryProvider,
} from '../../ports/extension-host-capabilities'
import type { SessionEmbeddingModel } from '../multilingual-e5-session-embedding-model'
import {
  type SessionEmbeddingModelAvailability,
  SessionEmbeddingModelUnavailableError,
} from '../session-embedding-model-files'

const BYTES_PER_MB = 1_000_000
const PERCENT = 100

function belongsTo(
  provider: RegisteredExtensionMemoryProvider,
  extensionId: string,
  packageScope: string | undefined,
  projectPath: string | undefined,
) {
  return (
    provider.extensionId === extensionId &&
    (packageScope === undefined || provider.packageScope === packageScope) &&
    (projectPath === undefined || provider.projectPath === projectPath)
  )
}

function samePackageScope(
  a: RegisteredExtensionMemoryProvider,
  b: RegisteredExtensionMemoryProvider,
) {
  return (
    a.extensionId === b.extensionId &&
    a.packageScope === b.packageScope &&
    a.projectPath === b.projectPath
  )
}

function scopeLabel(provider: RegisteredExtensionMemoryProvider) {
  return provider.packageScope === 'project' && provider.projectPath !== undefined
    ? `project "${provider.projectPath}"`
    : 'global scope'
}

/**
 * The Memory providers of the running `trusted.main` extensions (ADR 0097), in registration order.
 * A package registers again under the same key after a reload: the new one replaces the old.
 */
export function makeInMemoryExtensionMemoryProviderRegistry() {
  const providers = new Map<string, RegisteredExtensionMemoryProvider>()
  const listeners = new Set<(event: ExtensionMemoryProviderChangeEvent) => void>()

  const emit = (event: ExtensionMemoryProviderChangeEvent) => {
    for (const listener of [...listeners]) {
      try {
        listener(event)
      } catch {
        // The listener owns its error handling; the registry only isolates it.
      }
    }
  }

  const remove = (provider: RegisteredExtensionMemoryProvider) => {
    if (providers.get(provider.key) !== provider) return
    providers.delete(provider.key)
    emit({ kind: 'unregistered', key: provider.key, extensionId: provider.extensionId })
  }

  const registry: ExtensionMemoryProviderRegistryShape = {
    register: (provider) => {
      const existing = providers.get(provider.key)
      if (existing !== undefined) {
        if (!samePackageScope(existing, provider)) {
          throw new Error(
            `Memory provider "${provider.key}" is already registered from ${scopeLabel(existing)} and cannot be replaced from ${scopeLabel(provider)}.`,
          )
        }
        providers.delete(existing.key)
        emit({ kind: 'unregistered', key: existing.key, extensionId: existing.extensionId })
      }
      providers.set(provider.key, provider)
      emit({ kind: 'registered', key: provider.key, extensionId: provider.extensionId })
      return () => remove(provider)
    },
    unregisterForExtension: (extensionId, packageScope, projectPath) => {
      for (const provider of [...providers.values()]) {
        if (belongsTo(provider, extensionId, packageScope, projectPath)) remove(provider)
      }
    },
    notifyChanged: (extensionId, providerId) => {
      const keys =
        providerId === undefined
          ? [...providers.values()]
              .filter((provider) => provider.extensionId === extensionId)
              .map((provider) => provider.key)
          : [extensionMemoryProviderKey(extensionId, providerId)].filter((key) =>
              providers.has(key),
            )
      for (const key of keys) emit({ kind: 'notes-changed', key, extensionId })
    },
    get: (key) => providers.get(key) ?? null,
    listRegistered: () => [...providers.values()],
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
  return registry
}

export const InMemoryExtensionMemoryProviderRegistryLive = Layer.sync(
  ExtensionMemoryProviderRegistry,
  () => ExtensionMemoryProviderRegistry.of(makeInMemoryExtensionMemoryProviderRegistry()),
)

export interface SessionEmbeddingExtensionEmbeddingsHostOptions {
  readonly loadModel?: () => Promise<SessionEmbeddingModel>
}

async function loadDefaultModel() {
  const { defaultSessionEmbeddingModel } =
    await import('../multilingual-e5-session-embedding-model')
  return defaultSessionEmbeddingModel
}

function unavailable(availability: Exclude<SessionEmbeddingModelAvailability, { state: 'ready' }>) {
  const message = matchBy(availability, 'state')
    .with('missing', () => 'The local embedding model has not been downloaded yet.')
    .with('downloading', (current) => {
      const percent = Math.floor((current.receivedBytes / current.totalBytes) * PERCENT)
      const total = Math.round(current.totalBytes / BYTES_PER_MB)
      return `Downloading the local embedding model (${String(percent)}% of ${String(total)} MB).`
    })
    .with(
      'offline',
      (current) =>
        `The local embedding model could not be downloaded while offline (${current.reason}).`,
    )
    .with('failed', (current) => `The local embedding model download failed (${current.reason}).`)
    .exhaustive()
  return {
    available: false,
    state: availability.state,
    message,
  } satisfies ExtensionEmbeddingsUnavailable
}

function failed(error: unknown) {
  if (error instanceof SessionEmbeddingModelUnavailableError) {
    return error.availability.state === 'ready'
      ? ({
          available: false,
          state: 'failed',
          message: error.message,
        } satisfies ExtensionEmbeddingsUnavailable)
      : unavailable(error.availability)
  }
  const reason = error instanceof Error ? error.message : String(error)
  return {
    available: false,
    state: 'failed',
    message: `The local embedding model failed: ${reason}`,
  } satisfies ExtensionEmbeddingsUnavailable
}

/**
 * Shares the Session discovery model with extensions. Not ready means an answer, never a wait:
 * reading the availability may start the one-time download (as Session search does), but an
 * `embed` call only reaches the model once it is on disk.
 */
export function makeSessionEmbeddingExtensionEmbeddingsHost(
  options: SessionEmbeddingExtensionEmbeddingsHostOptions = {},
) {
  const loadModel = options.loadModel ?? loadDefaultModel
  const ready = async (model: SessionEmbeddingModel) => {
    const availability = (await model.availability?.()) ?? { state: 'ready' as const }
    return availability.state === 'ready' ? null : unavailable(availability)
  }

  const info = async () => {
    const model = await loadModel()
    return (
      (await ready(model)) ??
      ({
        available: true,
        modelId: model.metadata.id,
        dimensions: model.metadata.dimensions,
      } satisfies ExtensionEmbeddingsAvailableInfo)
    )
  }

  const embed = async (request: Parameters<ExtensionEmbeddingsHostShape['embed']>[0]) => {
    const model = await loadModel()
    const notReady = await ready(model)
    if (notReady !== null) return notReady
    const vectors =
      request.texts.length === 0
        ? []
        : request.purpose === 'query'
          ? await model.embedQueries(request.texts)
          : await model.embedPassages(request.texts)
    return {
      available: true,
      modelId: model.metadata.id,
      dimensions: model.metadata.dimensions,
      vectors: vectors.map((vector) => Array.from(vector)),
    } satisfies ExtensionEmbeddingsAvailableResult
  }

  const answer = <T>(attempt: () => Promise<T>) =>
    Effect.tryPromise({ try: attempt, catch: failed }).pipe(
      Effect.catch((unavailableAnswer) => Effect.succeed(unavailableAnswer)),
    )

  return ExtensionEmbeddingsHost.of({
    info: () => answer(info),
    embed: (request) => answer(() => embed(request)),
  })
}

export const SessionEmbeddingExtensionEmbeddingsHostLive = Layer.sync(ExtensionEmbeddingsHost, () =>
  makeSessionEmbeddingExtensionEmbeddingsHost(),
)
