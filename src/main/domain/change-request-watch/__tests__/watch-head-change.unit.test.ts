import { describe, expect, it } from 'vitest'
import { WATCH_NO_CHECKS_MS } from '../watch-check-findings'
import { WATCH_MAX_HEAD_WAITS } from '../watch-model'
import { WATCH_HEAD_WAIT_MS } from '../watch-head-move'
import { WATCH_POLL_MS } from '../watch-progress'
import { fakeRequest, watchHarness } from './watch-test-support'

/*
 * A push moves the head branch at once, and GitHub moves the request to it some seconds later:
 * until then it names the old head and lists the old head's checks. A watch started in between
 * must neither wake nor end on those checks (QA of 395286b5c: "passed on commit 13b6255" while
 * the head was already ba4e3b2).
 */

/** A request just pushed to: the branch is at `bbbbbbb2`, the request still at `aaaaaaa1`. */
function justPushed(status: 'passed' | 'failed') {
  return fakeRequest({
    headCommit: 'aaaaaaa1',
    branchCommit: 'bbbbbbb2',
    checks: [{ id: 'ci', name: 'CI', status, required: true }],
    logs: { ci: 'the old run failed' },
  })
}

/** GitHub catches up with the push: the request names the new head, which has no checks yet. */
function catchUp(request: ReturnType<typeof fakeRequest>) {
  request.headCommit = 'bbbbbbb2'
  request.branchCommit = null
  request.checks = []
}

describe('a watch started soon after a push', () => {
  it('neither wakes nor ends on the passed checks of the head the push replaced', async () => {
    const request = justPushed('passed')
    const harness = watchHarness('checks', request)

    const waited = await harness.poll()
    expect(waited.ending).toBeNull()
    expect(waited.pendingJson).toBeNull()
    expect(waited.checksRunning).toBe(true)
    expect(waited.nextReadAt).toBe(harness.now() + WATCH_HEAD_WAIT_MS)

    catchUp(request)
    harness.advance(WATCH_HEAD_WAIT_MS)
    expect((await harness.poll()).ending).toBeNull()
    request.checks = [{ id: 'ci', name: 'CI', status: 'pending', required: true }]
    expect((await harness.poll()).ending).toBeNull()
    request.checks = [{ id: 'ci', name: 'CI', status: 'passed', required: true }]
    expect((await harness.poll()).ending).toBe('checks-finished')

    const text = harness.wake()?.text ?? ''
    expect(text).toContain('Every required check passed on commit bbbbbbb')
    expect(text).not.toContain('aaaaaaa')
  })

  it('does not report the failed checks of the old run', async () => {
    const request = justPushed('failed')
    const harness = watchHarness('checks', request)

    await harness.poll()

    expect(harness.wake()).toBeNull()
    expect(harness.calls.some((call) => call.method === 'checkLogs')).toBe(false)
  })

  it('does not take checks read at another moment for the head the summary named', async () => {
    const request = fakeRequest({
      headCommit: 'bbbbbbb2',
      checksHeadCommit: 'aaaaaaa1',
      checks: [{ id: 'ci', name: 'CI', status: 'passed', required: true }],
    })
    const harness = watchHarness('checks', request)

    const waited = await harness.poll()

    expect(waited.ending).toBeNull()
    expect(waited.pendingJson).toBeNull()
  })

  it('reads fresh while it has no state or waits for the head, and from the cache after', async () => {
    const request = justPushed('passed')
    const harness = watchHarness('closed', request)
    const freshReads = () =>
      harness.calls
        .filter((call) => call.method === 'summary' || call.method === 'checks')
        .map((call) => call.fresh)

    await harness.poll()
    expect(freshReads()).toEqual([true, true])
    await harness.poll()
    expect(freshReads()).toEqual([true, true, true, true])
    catchUp(request)
    await harness.poll()
    await harness.poll()
    expect(freshReads().slice(-2)).toEqual([false, false])
  })

  it(`trusts the request's head after ${WATCH_MAX_HEAD_WAITS} reads that waited for it`, async () => {
    const request = justPushed('passed')
    const harness = watchHarness('checks', request)

    for (let read = 0; read < WATCH_MAX_HEAD_WAITS; read++) {
      const waited = await harness.poll()
      expect(waited.ending).toBeNull()
      harness.advance(WATCH_HEAD_WAIT_MS)
    }
    const trusted = await harness.poll()

    expect(trusted.ending).toBe('checks-finished')
    expect(trusted.nextReadAt).toBe(harness.now() + WATCH_POLL_MS)
    expect(harness.wake()?.text).toContain('Every required check passed on commit aaaaaaa')
  })

  it('waits once for a branch that stays ahead, and again only after the head settled', async () => {
    const request = justPushed('failed')
    const harness = watchHarness('closed', request)
    for (let read = 0; read < WATCH_MAX_HEAD_WAITS; read++) {
      await harness.poll()
      harness.advance(WATCH_HEAD_WAIT_MS)
    }

    // The branch is still ahead: every read from here takes the request's head.
    expect((await harness.poll()).nextReadAt).toBe(harness.now() + WATCH_POLL_MS)
    harness.advance(WATCH_POLL_MS)
    expect((await harness.poll()).nextReadAt).toBe(harness.now() + WATCH_POLL_MS)

    catchUp(request)
    harness.advance(WATCH_POLL_MS)
    await harness.poll()
    request.branchCommit = 'ccccccc3'
    harness.advance(WATCH_POLL_MS)
    expect((await harness.poll()).nextReadAt).toBe(harness.now() + WATCH_HEAD_WAIT_MS)
  })

  it('still ends on a repository that runs no checks once the head settled', async () => {
    const request = fakeRequest({ branchCommit: 'bbbbbbb2' })
    const harness = watchHarness('checks', request)
    expect((await harness.poll()).ending).toBeNull()

    catchUp(request)
    expect((await harness.poll()).ending).toBeNull()
    harness.advance(WATCH_NO_CHECKS_MS - 1)
    expect((await harness.poll()).ending).toBeNull()
    harness.advance(1)
    expect((await harness.poll()).ending).toBe('checks-finished')
    expect(harness.wake()?.text).toContain('No checks started on commit bbbbbbb')
  })

  // QA of 51c9af6fb: a watch started 3 to 5 seconds after a push read the new head before the
  // host listed its checks, and the Session's row showed none running until the next poll.
  it('reads a head without checks again soon, once, to find the checks of a push', async () => {
    const request = fakeRequest()
    const harness = watchHarness('checks', request)

    const first = await harness.poll()
    expect(first.checksRunning).toBe(false)
    expect(first.nextReadAt).toBe(harness.now() + WATCH_HEAD_WAIT_MS)

    harness.advance(WATCH_HEAD_WAIT_MS)
    request.checks = [{ id: 'ci', name: 'CI', status: 'pending', required: true }]
    const second = await harness.poll()
    expect(second.checksRunning).toBe(true)
    expect(second.nextReadAt).toBe(harness.now() + WATCH_POLL_MS)
  })

  it('reads a head that still has no checks at the usual pace after the early read', async () => {
    const harness = watchHarness('checks', fakeRequest())
    await harness.poll()
    harness.advance(WATCH_HEAD_WAIT_MS)

    expect((await harness.poll()).nextReadAt).toBe(harness.now() + WATCH_POLL_MS)
  })
})
