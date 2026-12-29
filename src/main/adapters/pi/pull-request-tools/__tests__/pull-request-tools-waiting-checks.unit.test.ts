import { describe, expect, it } from 'vitest'
import { ok } from '../../../../services/source-control/__tests__/change-request-service-fixtures'
import { parsed, pullRequestToolsHarness } from './pull-request-tools.test-harness'

/*
 * A check that waits for a maintainer to approve its workflow run (#702): the agent learns that it
 * waits on a person and that it must not try to approve it, and no tool action approves.
 */

const WAITING = {
  id: 'workflow-run:10',
  name: 'CI',
  status: 'pending' as const,
  url: 'https://github.com/acme/app/actions/runs/10',
  description: 'This workflow run waits for a maintainer to approve it.',
  waitingOn: { kind: 'workflow-approval' as const, author: 'mona' },
}

function harness() {
  return pullRequestToolsHarness({
    capabilities: { checks: true, checkLogs: true, rerunChecks: true, approveWorkflowRuns: true },
    driver: {
      checks: async () =>
        ok({
          headCommit: 'abc',
          state: 'pending' as const,
          checks: [{ id: 'c1', name: 'lint', status: 'passed' as const, url: null }, WAITING],
        }),
    },
  })
}

describe('pull_request_checks on runs that wait for approval', () => {
  // checksSection dropped waitingOn and said nothing of the wait: the run read as running.
  it('says the runs wait for a maintainer and that the agent must not approve them', async () => {
    const { run } = harness()

    const answer = parsed(await run('pull_request_checks', { number: 7, action: 'list' }))

    expect(answer).toMatchObject({
      state: 'pending',
      waitingForPerson:
        '1 workflow run waits for a maintainer to approve it before it runs. Only a person approves these on the host. Tell the person which ones wait. Do not try to approve them, re-run them or push to get past them.',
      checks: expect.arrayContaining([
        expect.objectContaining({ id: 'workflow-run:10', waitingOn: WAITING.waitingOn }),
      ]),
    })
  })

  it('says it in pull_request_read too', async () => {
    const { run } = harness()

    const answer = parsed(await run('pull_request_read', { number: 7, sections: ['checks'] }))

    expect(JSON.stringify(answer)).toContain('Do not try to approve them')
  })

  it('offers no action that approves a run', async () => {
    const { run } = harness()

    const result = await run('pull_request_checks', { number: 7, action: 'approve' })

    expect(result.text).toMatch(/action/u)
    expect(result.text).not.toContain('approved')
  })
})
