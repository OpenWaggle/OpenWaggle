import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { RunId, SessionId } from '@shared/types/brand'
import { SESSION_CONTROL_CONTRACT_VERSION } from '@shared/types/session-control'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { submitSessionMessage } from '../../application/session-control-service'
import { SessionControlRunLifecycleRepository } from '../../ports/session-control-run-lifecycle-repository'
import { makeSessionControlRunLifecycleTestLayer } from './sqlite-session-control-run-lifecycle-test-layer'

const loggedStops: unknown[] = []

vi.mock('../../logger', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../logger')>()
  return {
    ...actual,
    createLogger: (namespace: string) => {
      const logger = actual.createLogger(namespace)
      return namespace === 'session-host/run-interruption'
        ? { ...logger, info: (_message: string, data?: unknown) => loggedStops.push(data) }
        : logger
    },
  }
})

function replaceRun(previousRunId: string) {
  return Effect.gen(function* () {
    const lifecycle = yield* SessionControlRunLifecycleRepository
    if (!lifecycle.replaceWithExternal) {
      return yield* Effect.die('external replacement lifecycle unavailable')
    }
    return yield* lifecycle.replaceWithExternal({
      sessionId: SessionId('session-target'),
      previousRunId: RunId(previousRunId),
      runId: RunId(`waggle-after-${previousRunId}`),
      intent: {
        text: 'Use Waggle.',
        attachmentIds: [],
        callerId: 'gui:local-user',
        acceptedAt: 2000,
        idempotencyKey: `waggle-after-${previousRunId}`,
      },
    })
  })
}

describe('logging an external Run replacement', () => {
  let temporaryRoot = ''

  beforeEach(async () => {
    loggedStops.length = 0
    temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-external-run-log-'))
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  // #667: every stop is logged, and only once the replacement that stops it is committed.
  it('logs the replaced Run once, and nothing for a refused replacement', async () => {
    const layer = makeSessionControlRunLifecycleTestLayer(path.join(temporaryRoot, 'log.sqlite'))
    const results = await Effect.runPromise(
      Effect.gen(function* () {
        yield* submitSessionMessage({
          callerId: 'local-user',
          request: {
            contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
            requestId: 'request-start',
            idempotencyKey: 'idempotency-start',
            command: {
              operation: 'message',
              sessionId: 'session-target',
              input: { text: 'Start working.', attachmentIds: [] },
            },
          },
        })
        const lifecycle = yield* SessionControlRunLifecycleRepository
        yield* lifecycle.activate({
          sessionId: SessionId('session-target'),
          runId: RunId('run-next'),
        })
        const refused = yield* replaceRun('another-run')
        const logsAfterRefusal = loggedStops.length
        const accepted = yield* replaceRun('run-next')
        return { refused, logsAfterRefusal, accepted }
      }).pipe(Effect.provide(layer)),
    )

    expect(results.refused).toMatchObject({ accepted: false })
    expect(results.logsAfterRefusal).toBe(0)
    expect(results.accepted).toMatchObject({ accepted: true })
    expect(loggedStops).toEqual([
      {
        sessionId: 'session-target',
        runId: 'run-next',
        previousState: expect.any(String),
        callerId: 'gui:local-user',
      },
    ])
  })
})
