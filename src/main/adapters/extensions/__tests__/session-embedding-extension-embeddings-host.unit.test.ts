import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import type { SessionEmbeddingModel } from '../../multilingual-e5-session-embedding-model'
import type { SessionEmbeddingModelAvailability } from '../../session-embedding-model-files'
import { SessionEmbeddingModelUnavailableError } from '../../session-embedding-model-files'
import { makeSessionEmbeddingExtensionEmbeddingsHost } from '../session-embedding-extension-embeddings-host'

const METADATA = { id: 'test/e5', revision: 'r1', dimensions: 3, dtype: 'q8' } as const

function fakeModel(
  availability: SessionEmbeddingModelAvailability | undefined,
  overrides: Partial<Pick<SessionEmbeddingModel, 'embedQueries' | 'embedPassages'>> = {},
) {
  const embedQueries = vi.fn(async (texts: readonly string[]) =>
    texts.map((text) => new Float32Array([1, text.length, 0])),
  )
  const embedPassages = vi.fn(async (texts: readonly string[]) =>
    texts.map((text) => new Float32Array([0, text.length, 1])),
  )
  const model: SessionEmbeddingModel = {
    metadata: METADATA,
    embedQueries: overrides.embedQueries ?? embedQueries,
    embedPassages: overrides.embedPassages ?? embedPassages,
    ...(availability === undefined ? {} : { availability: async () => availability }),
  }
  return { model, embedQueries, embedPassages }
}

function hostFor(model: SessionEmbeddingModel) {
  return makeSessionEmbeddingExtensionEmbeddingsHost({ loadModel: async () => model })
}

describe('embeddings capability host', () => {
  it('answers an empty list of texts with no vectors, without running the model', async () => {
    const { model, embedQueries, embedPassages } = fakeModel({ state: 'ready' })
    const host = hostFor(model)

    const query = await Effect.runPromise(host.embed({ texts: [], purpose: 'query' }))
    const passage = await Effect.runPromise(host.embed({ texts: [], purpose: 'passage' }))

    const empty = { available: true, modelId: 'test/e5', dimensions: 3, vectors: [] }
    expect(query).toEqual(empty)
    expect(passage).toEqual(empty)
    expect(embedQueries).not.toHaveBeenCalled()
    expect(embedPassages).not.toHaveBeenCalled()
  })

  it('reports the model and embeds queries and passages when it is ready', async () => {
    const { model, embedQueries, embedPassages } = fakeModel({ state: 'ready' })
    const host = hostFor(model)

    expect(await Effect.runPromise(host.info())).toEqual({
      available: true,
      modelId: 'test/e5',
      dimensions: 3,
    })
    const query = await Effect.runPromise(host.embed({ texts: ['ab'], purpose: 'query' }))
    const passage = await Effect.runPromise(host.embed({ texts: ['ab', 'c'], purpose: 'passage' }))

    expect(query).toEqual({
      available: true,
      modelId: 'test/e5',
      dimensions: 3,
      vectors: [[1, 2, 0]],
    })
    expect(passage).toMatchObject({
      available: true,
      vectors: [
        [0, 2, 1],
        [0, 1, 1],
      ],
    })
    expect(embedQueries).toHaveBeenCalledTimes(1)
    expect(embedPassages).toHaveBeenCalledTimes(1)
  })

  it('treats a model with no availability check as ready', async () => {
    const { model } = fakeModel(undefined)
    expect(await Effect.runPromise(hostFor(model).info())).toMatchObject({ available: true })
  })

  it.each([
    ['missing', { state: 'missing' }, 'missing', /not been downloaded/u],
    [
      'downloading',
      { state: 'downloading', receivedBytes: 50, totalBytes: 200 },
      'downloading',
      /25%/u,
    ],
    [
      'offline',
      { state: 'offline', reason: 'ENOTFOUND', retryAt: 1 },
      'offline',
      /offline \(ENOTFOUND\)/u,
    ],
    ['failed', { state: 'failed', reason: 'bad hash', retryAt: 1 }, 'failed', /bad hash/u],
  ] as const)(
    'answers %s without embedding or waiting for a download',
    async (_label, availability, state, message) => {
      const { model, embedQueries, embedPassages } = fakeModel(availability)
      const host = hostFor(model)

      const info = await Effect.runPromise(host.info())
      const embedded = await Effect.runPromise(host.embed({ texts: ['hello'], purpose: 'query' }))

      for (const answer of [info, embedded]) {
        expect(answer).toMatchObject({ available: false, state })
        expect(answer).toMatchObject({ message: expect.stringMatching(message) })
      }
      expect(embedQueries).not.toHaveBeenCalled()
      expect(embedPassages).not.toHaveBeenCalled()
    },
  )

  it('answers failed, with the reason, when the model throws', async () => {
    const { model } = fakeModel(
      { state: 'ready' },
      {
        embedQueries: async () => {
          throw new Error('model process exited')
        },
      },
    )

    expect(
      await Effect.runPromise(hostFor(model).embed({ texts: ['x'], purpose: 'query' })),
    ).toEqual({
      available: false,
      state: 'failed',
      message: 'The local embedding model failed: model process exited',
    })
  })

  it('answers with the availability a download that gave up reports mid-embed', async () => {
    const { model } = fakeModel(
      { state: 'ready' },
      {
        embedPassages: async () => {
          throw new SessionEmbeddingModelUnavailableError({
            state: 'offline',
            reason: 'ECONNRESET',
            retryAt: 1,
          })
        },
      },
    )

    expect(
      await Effect.runPromise(hostFor(model).embed({ texts: ['x'], purpose: 'passage' })),
    ).toMatchObject({ available: false, state: 'offline' })
  })

  it('does not load the model until the first call', async () => {
    const loadModel = vi.fn(async () => fakeModel({ state: 'ready' }).model)
    const host = makeSessionEmbeddingExtensionEmbeddingsHost({ loadModel })
    expect(loadModel).not.toHaveBeenCalled()
    await Effect.runPromise(host.info())
    expect(loadModel).toHaveBeenCalledTimes(1)
  })
})
