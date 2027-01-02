import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { afterEach, describe, expect, it } from 'vitest'
import {
  runLinks,
  useLinkDatabase,
} from '../../application/__tests__/linked-change-requests.test-support'
import { startIssueWatch } from '../../application/issue-watch'
import { listSessionLinkedIssues, unlinkIssue } from '../../application/linked-issues'
import {
  fakeIssue,
  issueComment,
  touchIssue,
} from '../../domain/change-request-watch/__tests__/issue-watch-test-support'
import { fakeRequest } from '../../domain/change-request-watch/__tests__/watch-test-support'
import { ChangeRequestWatchRepository } from '../../ports/change-request-watch-repository'
import { subscribeSessionHostEvents } from '../session-host-events'
import {
  DESKTOP_CALLER,
  pollerHarness,
  unwatchIssue,
  watchClosed,
  watchIssue,
} from './change-request-watch-poller.test-support'

const watchOf = (session: string) =>
  runLinks(listSessionLinkedIssues(SessionId(session))).then((links) => links[0]?.watch ?? null)

let stopEvents: () => void = () => undefined
const issueEvents: string[] = []
afterEach(() => {
  stopEvents()
  issueEvents.length = 0
})
function followIssueEvents() {
  stopEvents = subscribeSessionHostEvents((payload) => {
    if (payload.kind === 'session-issues-changed') issueEvents.push(payload.sessionId)
  })
}

describe('Issue watches in the poller', () => {
  useLinkDatabase()

  it('starts one watch, links the issue first, and starting it again changes nothing', async () => {
    followIssueEvents()
    const first = await watchIssue('other')
    const again = await watchIssue('other')

    expect(first).toMatchObject({
      status: 'started',
      link: { key: 'issue:gitlab.example.test/acme/widgets#7' },
    })
    expect(again.status).toBe('unchanged')
    expect(await watchOf('other')).toMatchObject({ startedBy: 'agent-tool', lastReadAt: null })
    expect(issueEvents).toContain('other')
  })

  it('refuses a plain link, which names no issue to read, and an address that is none', async () => {
    const start = (url: string) => runLinks(startIssueWatch(SessionId('other'), { url }, 'person'))

    expect(await start('https://example.test/notes/7')).toMatchObject({
      status: 'refused',
      reason: 'not-watchable',
    })
    expect(await start('not an address')).toMatchObject({
      status: 'refused',
      reason: 'invalid-url',
    })
    expect(await watchOf('other')).toBeNull()
  })

  it('reads an issue once for every Session watching it, and wakes each for a comment', async () => {
    const issue = fakeIssue()
    const harness = pollerHarness(fakeRequest(), issue)
    await watchIssue('other')
    await watchIssue('local')
    await harness.tick()
    expect(harness.issueCalls.filter((call) => call.method === 'detail')).toHaveLength(1)
    expect(harness.wakes).toEqual([])
    expect(await watchOf('other')).toMatchObject({ lastReadAt: expect.any(Number) })

    issue.comments.push(issueComment('mona', 'Can you take a look?'))
    touchIssue(issue)
    harness.advance()
    await harness.tick()

    expect(harness.issueCalls.filter((call) => call.method === 'detail')).toHaveLength(2)
    expect(harness.wakes.map((wake) => wake.sessionId).toSorted()).toEqual(['local', 'other'])
    expect(harness.wakes[0]?.idempotencyKey).toMatch(/^change-request-watch:/u)
    expect(harness.wakes[0]?.text).toContain('Can you take a look?')
    // The request side was never read for an issue.
    expect(harness.calls).toEqual([])
    expect(await watchOf('other')).not.toBeNull()
  })

  it('keeps the changes for a busy Session and sends them in one message once it is idle', async () => {
    const issue = fakeIssue({ labels: ['bug'] })
    const harness = pollerHarness(fakeRequest(), issue)
    await watchIssue('other')
    await harness.tick()
    harness.answer('busy')

    issue.labels = ['bug', 'p1']
    touchIssue(issue)
    harness.advance()
    await harness.tick()
    issue.comments.push(issueComment('mona', 'And a comment'))
    touchIssue(issue)
    harness.advance()
    await harness.tick()
    expect(harness.wakes).toEqual([])

    harness.answer('started')
    await harness.tick()
    expect(harness.wakes).toHaveLength(1)
    expect(harness.wakes[0]?.text).toContain('## Labels changed')
    expect(harness.wakes[0]?.text).toContain('And a comment')
    await harness.tick()
    expect(harness.wakes).toHaveLength(1)
  })

  it('keeps the watch after a close wake, and wakes again for the reopen', async () => {
    followIssueEvents()
    const issue = fakeIssue()
    const harness = pollerHarness(fakeRequest(), issue)
    await watchIssue('other')
    await harness.tick()

    issue.state = 'closed'
    issue.stateReason = 'completed'
    touchIssue(issue)
    harness.advance()
    await harness.tick()
    expect(harness.wakes).toHaveLength(1)
    expect(harness.wakes[0]?.text).toContain('The issue was closed as completed.')
    expect(await watchOf('other')).not.toBeNull()

    issue.state = 'open'
    touchIssue(issue)
    harness.advance()
    await harness.tick()
    expect(harness.wakes).toHaveLength(2)
    expect(harness.wakes[1]?.text).toContain('The issue was reopened.')
  })

  it('reports after a restart only what changed since the last delivered wake', async () => {
    const issue = fakeIssue()
    const harness = pollerHarness(fakeRequest(), issue)
    await watchIssue('other')
    await harness.tick()
    issue.comments.push(issueComment('mona', 'First remark'))
    touchIssue(issue)
    harness.advance()
    await harness.tick()
    expect(harness.wakes).toHaveLength(1)

    harness.restart()
    harness.advance()
    await harness.tick()
    expect(harness.wakes).toHaveLength(1)
    issue.comments.push(issueComment('mona', 'Second remark'))
    touchIssue(issue)
    harness.advance()
    await harness.tick()
    expect(harness.wakes).toHaveLength(2)
    expect(harness.wakes[1]?.text).toContain('Second remark')
    expect(harness.wakes[1]?.text).not.toContain('First remark')
  })

  // The wake row was once deleted and the same changes went out again, so the committed Run's
  // message was recorded as the person's.
  it('records a wake whose Run started before its delivery failed as started', async () => {
    const issue = fakeIssue()
    const harness = pollerHarness(fakeRequest(), issue)
    await watchIssue('other')
    await harness.tick()
    issue.comments.push(issueComment('mona', 'Please add a test'))
    touchIssue(issue)
    harness.answer('commits-then-fails')
    harness.advance()
    await harness.tick()

    harness.answer('started')
    await harness.tick()
    expect(harness.wakes).toEqual([])
    const kept = await runLinks(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        return yield* sql<{ readonly caller_id: string | null; readonly origin_json: string }>`
          SELECT caller_id, origin_json FROM change_request_watch_wakes
        `
      }),
    )
    // The wake names its watch for the Run's transcript row: the issue's address and number.
    expect(kept).toEqual([
      {
        caller_id: DESKTOP_CALLER,
        origin_json: JSON.stringify({
          url: 'https://gitlab.example.test/acme/widgets/-/issues/7',
          number: 7,
          title: null,
        }),
      },
    ])
  })

  it('delivers again a wake a stopped Host began but never started', async () => {
    const issue = fakeIssue()
    const harness = pollerHarness(fakeRequest(), issue)
    await watchIssue('other')
    await harness.tick()
    issue.comments.push(issueComment('mona', 'Still here'))
    touchIssue(issue)
    harness.answer('busy')
    harness.advance()
    await harness.tick()
    await runLinks(
      Effect.gen(function* () {
        const repository = yield* ChangeRequestWatchRepository
        const [stored] = yield* repository.listForSession(SessionId('other'))
        yield* repository.beginDelivery({
          kind: 'issue',
          sessionId: SessionId('other'),
          key: stored?.key ?? '',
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
    expect(harness.wakes[0]?.text).toContain('Still here')
  })

  it('stops with the link: unlinking, or stopping, or deleting the Session ends the watch', async () => {
    followIssueEvents()
    await watchIssue('other')
    expect(await unwatchIssue('other')).toEqual({ status: 'stopped' })
    expect(await unwatchIssue('other')).toEqual({ status: 'not-watched' })
    expect(await watchOf('other')).toBeNull()

    await watchIssue('other')
    await runLinks(
      Effect.gen(function* () {
        return yield* unlinkIssue(SessionId('other'), {
          url: 'https://gitlab.example.test/acme/widgets/-/issues/7',
        })
      }),
    )
    expect(await watchOf('other')).toBeNull()

    await watchIssue('local')
    await runLinks(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`DELETE FROM sessions WHERE id = ${'local'}`
      }),
    )
    const left = await runLinks(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        return yield* sql`SELECT session_id FROM session_issue_watches`
      }),
    )
    expect(left).toEqual([])
  })

  it("ends an archived Session's watch without reading", async () => {
    const harness = pollerHarness(fakeRequest(), fakeIssue())
    await watchIssue('other')
    await runLinks(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`UPDATE sessions SET archived = 1 WHERE id = ${'other'}`
      }),
    )
    await harness.tick()
    expect(await watchOf('other')).toBeNull()
    expect(harness.issueCalls).toEqual([])
  })

  it('serves a request and an issue in one pass, each through its own read', async () => {
    const issue = fakeIssue()
    const harness = pollerHarness(fakeRequest(), issue)
    await watchClosed('other')
    await watchIssue('other')
    await harness.tick()

    expect(harness.calls.some((call) => call.method === 'summary')).toBe(true)
    expect(harness.issueCalls.some((call) => call.method === 'detail')).toBe(true)
    // An issue tracker has no live events to hold open.
    expect(harness.holds.every((hold) => !hold.key.includes('widgets'))).toBe(true)
  })
})
