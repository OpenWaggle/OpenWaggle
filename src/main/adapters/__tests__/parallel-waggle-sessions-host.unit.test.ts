import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { SessionId } from '@shared/types/brand'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import { fromAny } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  type HostEffectRunOptions,
  type HostEffectRunner,
  setHostEffectRunner,
} from '../../application/host-effect-runner'
import { withMigrationDatabase } from '../../services/__tests__/database-migrations.test-harness'
import { makeHostParallelWaggleSessions } from '../parallel-waggle-sessions-host'

let folder = ''
beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-pw-sessions-'))
})
afterEach(async () => {
  await fs.rm(folder, { recursive: true, force: true })
})

const SESSION = SessionId('session-1')

type Answer = (
  effect: unknown,
  options?: HostEffectRunOptions,
) => Promise<Exit.Exit<unknown, unknown>>

/** The Host's sessions, whose every effect the runner answers as the test says. */
const withRunner = <A>(
  answer: Answer,
  body: (sessions: ReturnType<typeof makeHostParallelWaggleSessions>) => Effect.Effect<A, unknown>,
) => {
  setHostEffectRunner(fromAny<HostEffectRunner, Answer>(answer))
  return withMigrationDatabase(folder, (sql) => body(makeHostParallelWaggleSessions(sql)))
}

describe('the Parallel Waggle sessions on the Host runner', () => {
  it('hands an effect to the runner and returns what it answered', async () => {
    let signalSeen = false
    const exit = await withRunner(
      (_effect, options) => {
        signalSeen = options?.signal instanceof AbortSignal
        return Promise.resolve(Exit.succeed(undefined))
      },
      (sessions) => Effect.exit(sessions.archive(SESSION)),
    )
    expect(Exit.isSuccess(exit)).toBe(true)
    expect(signalSeen).toBe(true)
  })

  it('keeps a failure a typed Error and a defect a defect', async () => {
    const failed = await withRunner(
      () => Promise.resolve(Exit.fail('the Host said no')),
      (sessions) => Effect.exit(sessions.archive(SESSION)),
    )
    expect(Exit.isFailure(failed) && Cause.squash(failed.cause)).toEqual(
      new Error('the Host said no'),
    )
    expect(Exit.isFailure(failed) && Cause.hasFails(failed.cause)).toBe(true)
    const died = await withRunner(
      () => Promise.resolve(Exit.die(new Error('bug'))),
      (sessions) => Effect.exit(sessions.archive(SESSION)),
    )
    expect(Exit.isFailure(died) && Cause.hasDies(died.cause)).toBe(true)
    expect(Exit.isFailure(died) && Cause.hasFails(died.cause)).toBe(false)
  })

  it('aborts the Host’s effect when the caller is interrupted', async () => {
    let aborted = false
    await withRunner(
      (_effect, options) =>
        new Promise((resolve) => {
          options?.signal?.addEventListener('abort', () => {
            aborted = true
            resolve(Exit.interrupt())
          })
        }),
      (sessions) =>
        Effect.gen(function* () {
          const fiber = yield* Effect.forkChild(sessions.archive(SESSION))
          yield* Effect.sleep(20)
          yield* Fiber.interrupt(fiber)
        }),
    )
    expect(aborted).toBe(true)
  })
})
