import { describe, expect, it } from 'vitest'
import { WATCH_NO_CHECKS_MS } from '../watch-check-findings'
import { WATCH_POLL_MS } from '../watch-progress'
import { fakeRequest, watchHarness } from './watch-test-support'

/*
 * watch-check-findings.ts `noChecksNews`, issue #702 story 51. A watch until the request closes said
 * nothing when a push started no checks: only a watch until checks ended, after four reads. Now
 * a head that shows no checks for `WATCH_NO_CHECKS_MS` is news once, where checks ran before.
 */

/** Polls every two minutes until `ms` have passed. */
async function pollFor(harness: ReturnType<typeof watchHarness>, ms: number) {
  for (let waited = 0; waited < ms; waited += WATCH_POLL_MS) {
    harness.advance(WATCH_POLL_MS)
    await harness.poll()
  }
}

describe('a push that started no checks', () => {
  it('wakes a watch until the request closes once, and the watch goes on', async () => {
    const request = fakeRequest({ checks: [{ id: 'ci', name: 'CI', status: 'passed' }] })
    const harness = watchHarness('closed', request)
    await harness.poll()
    request.headCommit = 'bbbbbbb2'
    request.checks = []
    await harness.poll()
    await pollFor(harness, WATCH_NO_CHECKS_MS - WATCH_POLL_MS)
    expect(harness.wake()).toBeNull()

    harness.advance(WATCH_POLL_MS)
    const progress = await harness.poll()
    expect(progress.ending).toBeNull()
    const wake = harness.wake()
    expect(wake?.ends).toBe(false)
    expect(wake?.text).toContain('No checks started on commit bbbbbbb')
    expect(wake?.text).toContain(
      'No checks started on the head commit. Tell the person in one line.',
    )
    expect(wake?.text).toContain('The watch keeps going until the pull request merges or closes.')

    await pollFor(harness, WATCH_NO_CHECKS_MS)
    expect(harness.wake()).toBeNull()
  })

  it('says nothing to a watch until the request closes in a repository that runs no checks', async () => {
    const request = fakeRequest()
    const harness = watchHarness('closed', request)
    await harness.poll()
    request.headCommit = 'bbbbbbb2'
    await pollFor(harness, 2 * WATCH_NO_CHECKS_MS)
    expect(harness.wake()).toBeNull()
  })
})
