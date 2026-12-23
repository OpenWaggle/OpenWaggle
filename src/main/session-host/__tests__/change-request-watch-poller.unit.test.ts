import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { describe, expect, it } from 'vitest'
import {
  changedSessions,
  forgetChangedSessions,
  insertRun,
  runLinks,
  useLinkDatabase,
} from '../../application/__tests__/linked-change-requests.test-support'
import {
  listSessionChangeRequestWatches,
  startChangeRequestWatch,
} from '../../application/change-request-watch'
import {
  comment,
  type FakeRequest,
  fakeReads,
  fakeRequest,
  REQUEST_URL,
  touch,
} from '../../domain/change-request-watch/__tests__/watch-test-support'
import { prepareWatchWake } from '../../domain/change-request-watch/watch-message'
import { readWatchedChangeRequest } from '../../domain/change-request-watch/watch-observation'
import { advanceWatch, WATCH_POLL_MS } from '../../domain/change-request-watch/watch-progress'
import { ChangeRequestWatchRepository } from '../../ports/change-request-watch-repository'
import {
  type ChangeRequestWatchDelivery,
  type ChangeRequestWatchWake,
  createChangeRequestWatchPoller,
} from '../change-request-watch-poller'

const LOGIC = { readWatchedChangeRequest, advanceWatch, prepareWatchWake }

const DESKTOP_CALLER = 'gui:local-user'

/**
 * How the fake Host answers a wake: as Session Control would, or by committing the Run as the
 * desktop user and then failing, as a delivery does when publishing its response throws.
 */
type FakeDelivery = ChangeRequestWatchDelivery | 'commits-then-fails'

/** A poller over the test database, a fake host and a clock the test moves. */
function pollerHarness(request: FakeRequest) {
  let offset = 0
  let answer: FakeDelivery = 'started'
  const wakes: ChangeRequestWatchWake[] = []
  const { reads, calls } = fakeReads(request)
  let loads = 0
  const make = () =>
    createChangeRequestWatchPoller({
      now: () => Date.now() + offset,
      logic: async () => {
        loads += 1
        return LOGIC
      },
      reads: () => reads,
      deliver: (wake) =>
        Effect.gen(function* () {
          if (answer !== 'commits-then-fails') {
            if (answer === 'started') wakes.push(wake)
            return answer
          }
          const repository = yield* ChangeRequestWatchRepository
          const { idempotencyKey } = wake
          yield* repository.recordWakeCaller({ idempotencyKey, callerId: DESKTOP_CALLER })
          yield* insertRun(wake.sessionId, 'run-committed', idempotencyKey, DESKTOP_CALLER)
          return yield* Effect.fail(new Error('Publishing the response failed.'))
        }),
    })
  let poller = make()
  return {
    tick: () => runLinks(poller.tick),
    /** The next poll is due. */
    advance: () => {
      offset += WATCH_POLL_MS
    },
    answer: (next: FakeDelivery) => {
      answer = next
    },
    /** A new Host process over the same database. */
    restart: () => {
      poller = make()
    },
    wakes,
    calls,
    loads: () => loads,
  }
}

const watchClosed = (session: string) =>
  runLinks(
    startChangeRequestWatch(
      SessionId(session),
      { url: REQUEST_URL },
      { until: 'closed', startedBy: 'agent-tool' },
    ),
  )

const summaries = (session: string) => runLinks(listSessionChangeRequestWatches(SessionId(session)))

describe('Change request watches', () => {
  useLinkDatabase()

  it('loads nothing while no watch is due', async () => {
    const harness = pollerHarness(fakeRequest())
    await harness.tick()
    expect(harness.loads()).toBe(0)
  })

  it('reads a request once for every Session watching it', async () => {
    const request = fakeRequest()
    const harness = pollerHarness(request)
    await watchClosed('other')
    await watchClosed('local')
    await harness.tick()
    expect(harness.calls.filter((call) => call.method === 'summary')).toHaveLength(1)
    await harness.tick()
    expect(harness.calls.filter((call) => call.method === 'summary')).toHaveLength(1)

    request.comments.push(comment('reviewer', 'Please add a test'))
    touch(request)
    harness.advance()
    await harness.tick()
    expect(harness.calls.filter((call) => call.method === 'summary')).toHaveLength(2)
    expect(harness.wakes.map((wake) => wake.sessionId).toSorted()).toEqual(['local', 'other'])
    expect(harness.wakes[0]?.idempotencyKey).toMatch(/^change-request-watch:/u)
  })

  it('keeps changes for a busy Session and sends them in one message once it is idle', async () => {
    const request = fakeRequest({ checks: [{ id: 'ci', name: 'CI', status: 'pending' }] })
    const harness = pollerHarness(request)
    await watchClosed('other')
    await harness.tick()
    harness.answer('busy')

    request.checks[0] = { id: 'ci', name: 'CI', status: 'failed' }
    harness.advance()
    await harness.tick()
    request.comments.push(comment('reviewer', 'And rename this'))
    touch(request)
    harness.advance()
    await harness.tick()
    expect(harness.wakes).toEqual([])

    harness.answer('started')
    await harness.tick()
    expect(harness.wakes).toHaveLength(1)
    expect(harness.wakes[0]?.text).toContain('## Checks that failed')
    expect(harness.wakes[0]?.text).toContain('And rename this')
    await harness.tick()
    expect(harness.wakes).toHaveLength(1)
  })

  it('reports after a restart only what changed since the last delivered wake', async () => {
    const request = fakeRequest()
    const harness = pollerHarness(request)
    await watchClosed('other')
    await harness.tick()
    request.comments.push(comment('reviewer', 'First remark'))
    touch(request)
    harness.advance()
    await harness.tick()
    expect(harness.wakes).toHaveLength(1)

    harness.restart()
    harness.advance()
    await harness.tick()
    expect(harness.wakes).toHaveLength(1)
    request.comments.push(comment('reviewer', 'Second remark'))
    touch(request)
    harness.advance()
    await harness.tick()
    expect(harness.wakes).toHaveLength(2)
    expect(harness.wakes[1]?.text).toContain('Second remark')
    expect(harness.wakes[1]?.text).not.toContain('First remark')
  })

  it('delivers again a wake a stopped Host began but never started', async () => {
    const request = fakeRequest()
    const harness = pollerHarness(request)
    await watchClosed('other')
    await harness.tick()
    request.state = 'merged'
    harness.answer('busy')
    harness.advance()
    await harness.tick()
    const [watch] = await summaries('other')
    await runLinks(
      Effect.gen(function* () {
        const repository = yield* ChangeRequestWatchRepository
        yield* repository.beginDelivery({
          sessionId: SessionId('other'),
          key: watch?.key ?? '',
          idempotencyKey: 'change-request-watch:other:lost',
          originJson: '{}',
          now: Date.now(),
        })
      }),
    )

    harness.restart()
    harness.answer('started')
    await harness.tick()
    expect(harness.wakes).toHaveLength(1)
    expect(harness.wakes[0]?.text).toContain('## Merged')
    // The merge ends the watch once its message is delivered.
    expect(await summaries('other')).toEqual([])
  })

  // Regression: the wake row was deleted and the same changes went out again, so the committed
  // Run's message was recorded as the person's.
  it('records a wake whose Run started before its delivery failed as started', async () => {
    const request = fakeRequest()
    const harness = pollerHarness(request)
    await watchClosed('other')
    await harness.tick()
    request.comments.push(comment('reviewer', 'Please add a test'))
    touch(request)
    harness.answer('commits-then-fails')
    harness.advance()
    await harness.tick()

    harness.answer('started')
    await harness.tick()
    expect(harness.wakes).toEqual([])
    const kept = await runLinks(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        return yield* sql<{ readonly caller_id: string | null }>`
          SELECT caller_id FROM change_request_watch_wakes
        `
      }),
    )
    expect(kept).toEqual([{ caller_id: DESKTOP_CALLER }])
  })

  it('stops a watch until checks once they finished', async () => {
    const request = fakeRequest({ checks: [{ id: 'ci', name: 'CI', status: 'pending' }] })
    const harness = pollerHarness(request)
    await runLinks(
      startChangeRequestWatch(
        SessionId('other'),
        { url: REQUEST_URL },
        { until: 'checks', startedBy: 'person' },
      ),
    )
    await harness.tick()
    expect((await summaries('other'))[0]?.watch.checksRunning).toBe(true)
    request.checks[0] = { id: 'ci', name: 'CI', status: 'passed' }
    harness.advance()
    forgetChangedSessions()
    await harness.tick()
    expect(harness.wakes).toHaveLength(1)
    expect(await summaries('other')).toEqual([])
    expect(changedSessions()).toContain('other')
  })

  it('stops a watch after its tenth wake in a row that brought a failed check', async () => {
    const request = fakeRequest({ checks: [{ id: 'ci', name: 'CI', status: 'pending' }] })
    const harness = pollerHarness(request)
    await watchClosed('other')
    await harness.tick()
    for (let push = 1; push <= 10; push += 1) {
      expect(await summaries('other')).toHaveLength(1)
      request.headCommit = `head${push}`
      request.checks[0] = { id: 'ci', name: 'CI', status: 'failed' }
      harness.advance()
      await harness.tick()
      expect(harness.wakes).toHaveLength(push)
    }
    expect(harness.wakes.at(-1)?.text).toContain('## The checks keep failing')
    expect(await summaries('other')).toEqual([])
  })

  it("ends an archived Session's watch without reading", async () => {
    const harness = pollerHarness(fakeRequest())
    await watchClosed('other')
    await runLinks(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`UPDATE sessions SET archived = 1 WHERE id = ${'other'}`
      }),
    )
    await harness.tick()
    expect(await summaries('other')).toEqual([])
    expect(harness.calls).toEqual([])
  })

  it("reads whether a Session can take a wake from the Host's records", async () => {
    const activity = await runLinks(
      Effect.gen(function* () {
        const repository = yield* ChangeRequestWatchRepository
        return yield* repository.sessionActivity(SessionId('other'))
      }),
    )
    expect(activity).toEqual({
      archived: false,
      activeRunId: null,
      followUpCount: 0,
      piSessionFile: null,
      latestRun: null,
    })
  })

  it("ends a deleted Session's watch with the Session", async () => {
    await watchClosed('other')
    await runLinks(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`DELETE FROM sessions WHERE id = ${'other'}`
      }),
    )
    expect(await summaries('other')).toEqual([])
  })
})
