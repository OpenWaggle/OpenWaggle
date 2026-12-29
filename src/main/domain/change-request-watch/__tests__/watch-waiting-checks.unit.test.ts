import { describe, expect, it } from 'vitest'
import { decodeWatchState } from '../watch-model'
import { fakeRequest, watchHarness } from './watch-test-support'

/*
 * watch-check-findings.ts, issue #702 story 51. A check that waits on a person (a deployment held
 * for an environment's reviewer, a workflow run held for a maintainer's approval) counted as a
 * running check: a watch until checks never ended, and the Session row showed checks running for
 * ever. It is now named once per head and does not keep the watch going.
 */

const HELD = {
  id: 'deploy',
  name: 'Deploy / production',
  status: 'pending' as const,
  waitingOn: { kind: 'environment-review' as const, environment: 'production' },
}

describe('a check that waits on a person', () => {
  it('wakes a watch until the request closes once per head, and adds nothing to the failed-check count', async () => {
    const request = fakeRequest({ checks: [{ id: 'ci', name: 'CI', status: 'pending' }] })
    const harness = watchHarness('closed', request)
    await harness.poll()
    request.checks = [{ id: 'ci', name: 'CI', status: 'passed' }, HELD]
    const progress = await harness.poll()
    expect(progress.checksRunning).toBe(false)
    const wake = harness.wake()
    expect(wake?.text).toContain('## Checks waiting for a person')
    expect(wake?.text).toContain(
      '- Deploy / production (https://ci.example/deploy) waits for a reviewer of the "production" environment to approve the deployment.',
    )
    expect(wake?.text).toContain(
      'Do not approve it yourself, push, or re-run checks to get past it',
    )
    expect(wake?.ends).toBe(false)
    expect(decodeWatchState(wake?.stateJson ?? null)?.failedCheckWakes ?? 0).toBe(0)

    await harness.poll()
    expect(harness.wake()).toBeNull()

    // A push holds the new head's deployment again: that is news for the new head.
    request.headCommit = 'bbbbbbb2'
    await harness.poll()
    expect(harness.wake()?.text).toContain('These checks on commit bbbbbbb wait for a person')
  })

  it('ends a watch until checks when the rest finished, and says what still waits', async () => {
    const request = fakeRequest({
      checks: [
        { id: 'ci', name: 'CI', status: 'pending' },
        {
          id: 'run',
          name: 'CI / e2e',
          status: 'pending',
          waitingOn: { kind: 'workflow-approval', author: 'first-timer' },
        },
      ],
    })
    const harness = watchHarness('checks', request)
    const first = await harness.poll()
    expect(first.ending).toBeNull()
    expect(harness.wake()?.text).toContain(
      'waits for a maintainer to approve its workflow run, which @first-timer started.',
    )

    request.checks[0] = { id: 'ci', name: 'CI', status: 'passed' }
    expect((await harness.poll()).ending).toBe('checks-finished')
    const last = harness.wake()
    expect(last?.ends).toBe(true)
    // Named again in the last message, so the agent knows what it leaves behind.
    expect(last?.text).toContain('## Checks waiting for a person')
    expect(last?.text).toContain(
      'The other checks finished and the rest wait for a person, so this watch has ended.',
    )
  })
})
