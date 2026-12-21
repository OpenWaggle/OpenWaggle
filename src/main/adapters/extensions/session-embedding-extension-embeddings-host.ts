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
} from '../../ports/extension-embeddings-host'
import type { SessionEmbeddingModel } from '../multilingual-e5-session-embedding-model'
import {
  type SessionEmbeddingModelAvailability,
  SessionEmbeddingModelUnavailableError,
} from '../session-embedding-model-files'

const BYTES_PER_MB = 1_000_000
const PERCENT = 100

export interface SessionEmbeddingExtensionEmbeddingsHostOptions {
  /**
   * The model, loaded on first use so a Host whose extensions never embed never imports it. The
   * default is the Session discovery model: one download and one model process for both.
   */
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
    // Nothing to embed: the answer is known, and the model is not run for it.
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

  /** A model that throws is an answer too: `failed` with the reason. */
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
