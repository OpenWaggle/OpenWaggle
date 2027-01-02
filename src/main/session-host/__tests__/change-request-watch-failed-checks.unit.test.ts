/**
 * The cap on a watch whose checks keep failing, as the poller keeps its count in the stored state:
 * only a wake that started a Run counts, and a wake a stopped Host started counts once.
 */
import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import {
  insertRun,
  runLinks,
  useLinkDatabase,
} from '../../application/__tests__/linked-change-requests.test-support'
import {
  type FakeRequest,
  fakeRequest,
} from '../../domain/change-request-watch/__tests__/watch-test-support'
import { ChangeRequestWatchRepository } from '../../ports/change-request-watch-repository'
import {
  DESKTOP_CALLER,
  pollerHarness,
  summaries,
  watchClosed,
} from './change-request-watch-poller.test-support'

const CAPPED = '## The checks keep failing'

/** A watch of `request` whose first read is done, so the next read reports what changed. */
async function watching(request: FakeRequest) {
  const harness = pollerHarness(request)
  await watchClosed('other')
  await harness.tick()
  return harness
}

/** Pushes a commit whose check fails, and runs the next due poll. */
async function failedPush(
  request: FakeRequest,
  harness: ReturnType<typeof pollerHarness>,
  push: number,
) {
  request.headCommit = `head${push}`
  request.checks[0] = { id: 'ci', name: 'CI', status: 'failed' }
  harness.advance()
  await harness.tick()
}

/** Records a wake as a Host that stopped after its Run started and before it noted the delivery. */
function startedByAStoppedHost(key: string, idempotencyKey: string) {
  return runLinks(
    Effect.gen(function* () {
      const repository = yield* ChangeRequestWatchRepository
      yield* repository.beginDelivery({
        kind: 'change-request',
        sessionId: SessionId('other'),
        key,
        idempotencyKey,
        originJson: '{}',
        now: Date.now(),
      })
      yield* repository.recordWakeCaller({ idempotencyKey, callerId: DESKTOP_CALLER })
      yield* insertRun('other', 'run-of-a-stopped-host', idempotencyKey, DESKTOP_CALLER)
    }),
  )
}

describe('a watch whose checks keep failing, in the poller', () => {
  useLinkDatabase()

  it('stops after its tenth wake in a row that brought a failed check', async () => {
    const request = fakeRequest({ checks: [{ id: 'ci', name: 'CI', status: 'pending' }] })
    const harness = await watching(request)
    for (let push = 1; push <= 10; push += 1) {
      expect(await summaries('other')).toHaveLength(1)
      await failedPush(request, harness, push)
      expect(harness.wakes).toHaveLength(push)
    }
    expect(harness.wakes.at(-1)?.text).toContain(CAPPED)
    expect(await summaries('other')).toEqual([])
  })

  it('does not count a wake that did not start a Run', async () => {
    const request = fakeRequest({ checks: [{ id: 'ci', name: 'CI', status: 'pending' }] })
    const harness = await watching(request)
    for (let push = 1; push <= 8; push += 1) await failedPush(request, harness, push)

    // The ninth failure finds the Session busy, and two more tries are refused too.
    harness.answer('busy')
    await failedPush(request, harness, 9)
    await harness.tick()
    await harness.tick()
    harness.answer('started')
    await harness.tick()

    expect(harness.wakes).toHaveLength(9)
    expect(harness.wakes.at(-1)?.text).not.toContain(CAPPED)
    expect(await summaries('other')).toHaveLength(1)
    await failedPush(request, harness, 10)
    expect(harness.wakes.at(-1)?.text).toContain(CAPPED)
  })

  it('counts once a wake whose Run a stopped Host started', async () => {
    const request = fakeRequest({ checks: [{ id: 'ci', name: 'CI', status: 'pending' }] })
    const harness = await watching(request)
    for (let push = 1; push <= 8; push += 1) await failedPush(request, harness, push)
    harness.answer('busy')
    await failedPush(request, harness, 9)
    const [watch] = await summaries('other')
    await startedByAStoppedHost(watch?.key ?? '', 'change-request-watch:other:started')

    harness.restart()
    harness.answer('started')
    await harness.tick()
    harness.restart()
    await harness.tick()

    // The ninth was delivered by the stopped Host, so no message goes out for it again.
    expect(harness.wakes).toHaveLength(8)
    expect(await summaries('other')).toHaveLength(1)
    await failedPush(request, harness, 10)
    expect(harness.wakes).toHaveLength(9)
    expect(harness.wakes.at(-1)?.text).toContain(CAPPED)
  })
})
