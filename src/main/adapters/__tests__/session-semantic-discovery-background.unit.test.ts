import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as SqlClient from 'effect/sql/SqlClient'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionHostEventHub } from '../../application/session-host-event-hub'
import { SessionHostLiveness } from '../../application/session-host-liveness'
import {
  installSessionHostEventRuntime,
  subscribeSessionHostEvents,
} from '../../session-host/session-host-events'
import type { SessionEmbeddingModel } from '../multilingual-e5-session-embedding-model'
import { homeDirectory } from '../platform/platform-info'
import { SessionEmbeddingModelUnavailableError } from '../session-embedding-model-files'
import { SqliteSessionSemanticProjection } from '../sqlite-session-semantic-projection'
import {
  executeSessionQuery as executeQuery,
  makeSessionQueryRuntime as makeRuntime,
} from './sqlite-session-query-test-layer'

const loggerMocks = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn() }))

vi.mock('../../logger', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../logger')>()
  return {
    ...original,
    createLogger: (name: string) =>
      name === 'semantic-session-discovery'
        ? { ...original.createLogger(name), info: loggerMocks.info, warn: loggerMocks.warn }
        : original.createLogger(name),
  }
})

import {
  projectionLoop,
  runSemanticProjectionStep,
  SEMANTIC_PROJECTION_FAILURE_RETRY_BASE_MS,
  SEMANTIC_PROJECTION_FAILURE_RETRY_CAP_MS,
  semanticProjectionFailureRetryDelayMs,
  transcriptProjectionLoop,
} from '../session-semantic-discovery-background'

const MODEL_METADATA = {
  id: 'Xenova/multilingual-e5-small',
  revision: '761b726dd34fb83930e26aab4e9ac3899aa1fa78',
  dimensions: 2,
  dtype: 'q8',
} as const

function installRuntime() {
  const liveness = new SessionHostLiveness({
    idleGracePeriodMs: 60_000,
    requestShutdown: async () => undefined,
  })
  const release = installSessionHostEventRuntime({ eventHub: new SessionHostEventHub(), liveness })
  return () => {
    release()
    liveness.close()
  }
}

describe('semanticProjectionFailureRetryDelayMs', () => {
  it('doubles from 30 seconds up to the 30-minute cap', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(semanticProjectionFailureRetryDelayMs)).toEqual([
      30_000, 60_000, 120_000, 240_000, 480_000, 960_000, 1_800_000, 1_800_000,
    ])
    expect(semanticProjectionFailureRetryDelayMs(0)).toBe(SEMANTIC_PROJECTION_FAILURE_RETRY_BASE_MS)
    expect(semanticProjectionFailureRetryDelayMs(40)).toBe(SEMANTIC_PROJECTION_FAILURE_RETRY_CAP_MS)
  })
})

describe('semantic discovery background loops (issue #690)', () => {
  let cleanupRuntime: (() => void) | undefined
  let root = ''
  const runtimes: ReturnType<typeof makeRuntime>[] = []

  beforeEach(async () => {
    loggerMocks.info.mockReset()
    loggerMocks.warn.mockReset()
    cleanupRuntime = installRuntime()
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-semantic-bg-loop-'))
  })

  afterEach(async () => {
    cleanupRuntime?.()
    cleanupRuntime = undefined
    await Promise.all(runtimes.splice(0).map((runtime) => runtime.dispose()))
    await fs.rm(root, { recursive: true, force: true })
  })

  it('logs full cause chain with model metadata and persists sanitized cause detail on failure', async () => {
    const home = homeDirectory()
    const rawCause = new Error(
      `EACCES: permission denied, mkdir '${home}/private-model-cache' with Bearer super-secret-token-1234`,
    )
    const outerError = new Error('Semantic Session projection failed.', { cause: rawCause })
    const recordedMessages: string[] = []
    const events: SessionHostEventPayload[] = []
    const stopEvents = subscribeSessionHostEvents((payload) => events.push(payload))
    const sleepDelays: number[] = []
    let attempts = 0
    const stopLoop = Promise.withResolvers<void>()

    const target = {
      modelMetadata: MODEL_METADATA,
      prepareNextBatch: () =>
        Effect.suspend(() => {
          attempts += 1
          if (attempts === 1) return Effect.fail(outerError)
          stopLoop.resolve()
          return Effect.never
        }),
      recordFailure: (message: string) => Effect.sync(() => void recordedMessages.push(message)),
      readiness: () =>
        Effect.succeed({
          status: 'failed' as const,
          modelId: MODEL_METADATA.id,
          modelRevision: MODEL_METADATA.revision,
          reason: recordedMessages.at(-1) ?? '',
        }),
    }

    const fiber = Effect.runFork(
      projectionLoop(target, 0, (delayMs) => Effect.sync(() => void sleepDelays.push(delayMs))),
    )
    await stopLoop.promise
    await Effect.runPromise(Fiber.interrupt(fiber))
    stopEvents()

    expect(loggerMocks.warn).toHaveBeenCalledWith(
      'Semantic Session discovery preparation failed',
      expect.objectContaining({
        error: expect.stringContaining(
          `Error: Semantic Session projection failed. <- Error: EACCES: permission denied, mkdir '${home}/private-model-cache'`,
        ),
        modelId: MODEL_METADATA.id,
        revision: MODEL_METADATA.revision,
        consecutiveFailures: 1,
        retryDelayMs: 30_000,
      }),
    )
    expect(recordedMessages).toEqual([
      "Semantic Session projection failed. <- EACCES: permission denied, mkdir '~/private-model-cache' with Bearer [REDACTED_TOKEN]",
    ])
    expect(recordedMessages[0]).not.toContain(home)
    expect(recordedMessages[0]).not.toContain('super-secret-token-1234')
    expect(sleepDelays).toEqual([30_000])
    expect(events).toContainEqual({
      kind: 'semantic-discovery-readiness-changed',
      readiness: expect.objectContaining({ status: 'failed', reason: recordedMessages[0] }),
    })
  })

  it('persists sanitized cause through SqliteSessionSemanticProjection while stripping it for restricted callers', async () => {
    const home = homeDirectory()
    const failingModel: SessionEmbeddingModel = {
      metadata: MODEL_METADATA,
      embedQueries: async () => {
        throw new Error('unused')
      },
      embedPassages: async () => {
        throw new Error(
          `EROFS: read-only file system, mkdir '${home}/app.asar/.cache' Bearer secret-token-value`,
        )
      },
    }
    const runtime = makeRuntime(path.join(root, 'sanitized-readiness.sqlite'), failingModel)
    runtimes.push(runtime)
    const projection = await runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        return new SqliteSessionSemanticProjection(sql, failingModel)
      }),
    )

    const nextFailures = await runtime.runPromise(
      runSemanticProjectionStep(projection, 0, {
        failureLogMessage: 'Semantic Session discovery preparation failed',
        sleep: () => Effect.void,
      }),
    )
    expect(nextFailures).toBe(1)

    const readiness = await runtime.runPromise(projection.readiness())
    expect(readiness).toMatchObject({
      status: 'failed',
      reason:
        "Semantic Session projection failed. <- EROFS: read-only file system, mkdir '~/app.asar/.cache' Bearer [REDACTED_TOKEN]",
    })

    const restricted = await executeQuery(
      runtime,
      { operation: 'search', query: 'migration', mode: 'semantic', limit: 2 },
      {
        profileId: 'restricted-discoverer',
        profileName: 'restricted-discoverer',
        capabilities: ['sessions:discover'],
        scope: { projectPaths: ['/project-a'] },
        authorizationCeiling: 'ask-for-approval',
      },
    )
    expect(JSON.stringify(restricted)).not.toContain('EROFS')
    expect(JSON.stringify(restricted)).not.toContain('app.asar')
  })

  it.each([
    {
      name: 'projectionLoop',
      logMessage: 'Semantic Session discovery preparation failed',
      run: projectionLoop,
    },
    {
      name: 'transcriptProjectionLoop',
      logMessage: 'Semantic transcript preparation failed',
      run: transcriptProjectionLoop,
    },
  ] as const)(
    '$name backs off exponentially to 30 minutes and resets after a successful pass',
    async ({ logMessage, run }) => {
      const outcomes = [
        ...Array.from({ length: 8 }, () => 'fail' as const),
        'succeed' as const,
        'fail' as const,
      ]
      const sleepDelays: number[] = []
      const recorded: string[] = []
      let index = 0
      const done = Promise.withResolvers<void>()

      const target = {
        modelMetadata: MODEL_METADATA,
        prepareNextBatch: () =>
          Effect.suspend(() => {
            const outcome = outcomes[index]
            index += 1
            if (outcome === undefined) {
              done.resolve()
              return Effect.never
            }
            if (outcome === 'succeed') return Effect.succeed({ prepared: 1, pending: 0 })
            return Effect.fail(
              new Error('Outer failure.', { cause: new Error(`inner cause #${String(index)}`) }),
            )
          }),
        recordFailure: (message: string) => Effect.sync(() => void recorded.push(message)),
        readiness: () => Effect.succeed({ status: 'ready' as const }),
      }

      const fiber = Effect.runFork(
        run(target, 0, (delayMs) => Effect.sync(() => void sleepDelays.push(delayMs))),
      )
      await done.promise
      await Effect.runPromise(Fiber.interrupt(fiber))

      expect(sleepDelays).toEqual([
        30_000, 60_000, 120_000, 240_000, 480_000, 960_000, 1_800_000, 1_800_000, 30_000,
      ])
      expect([recorded.at(0), recorded.at(-1)]).toEqual([
        'Outer failure. <- inner cause #1',
        'Outer failure. <- inner cause #10',
      ])
      expect(loggerMocks.warn).toHaveBeenCalledTimes(9)
      const [first, eighth, ninth] = [0, 7, 8].map((n) => loggerMocks.warn.mock.calls[n])
      expect(first).toEqual([
        logMessage,
        {
          error: 'Error: Outer failure. <- Error: inner cause #1',
          modelId: MODEL_METADATA.id,
          revision: MODEL_METADATA.revision,
          consecutiveFailures: 1,
          retryDelayMs: 30_000,
        },
      ])
      expect(eighth?.[1]).toMatchObject({ consecutiveFailures: 8, retryDelayMs: 1_800_000 })
      expect(ninth?.[1]).toMatchObject({
        error: 'Error: Outer failure. <- Error: inner cause #10',
        consecutiveFailures: 1,
        retryDelayMs: 30_000,
      })
    },
  )

  it('waits for model availability without recording a failure or incrementing backoff', async () => {
    const unavailable = new Error('Semantic Session projection failed.', {
      cause: new SessionEmbeddingModelUnavailableError({
        state: 'offline',
        reason: 'ENOTFOUND',
        retryAt: Date.now() - 10,
      }),
    })
    const recordFailure = vi.fn(() => Effect.void)
    const target = {
      modelMetadata: MODEL_METADATA,
      prepareNextBatch: () => Effect.fail(unavailable),
      recordFailure,
    }
    const opts = {
      failureLogMessage: 'Semantic Session discovery preparation failed',
      sleep: () => Effect.void,
    }

    const nextFailures = await Effect.runPromise(runSemanticProjectionStep(target, 2, opts))

    expect(nextFailures).toBe(2)
    expect(recordFailure).not.toHaveBeenCalled()
    expect(loggerMocks.warn).not.toHaveBeenCalled()
    expect(loggerMocks.info).toHaveBeenCalledWith(
      'Semantic Session discovery waits for its model',
      {
        state: 'offline',
      },
    )
  })
})
