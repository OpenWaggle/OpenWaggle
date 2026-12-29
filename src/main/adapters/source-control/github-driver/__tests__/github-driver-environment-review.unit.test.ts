import { describe, expect, it } from 'vitest'
import { data, checkRun, githubDriver, graphqlBody, HEAD, TARGET } from './github-driver-fixtures'

/*
 * github-driver-check-contexts.ts `environmentReview`, issue #702 story 51. A job GitHub holds for a
 * reviewer of its deployment environment has check-run status `WAITING`, which read as an
 * ordinary pending check: a watch until checks then waited for it for ever. The reply shapes are
 * GitHub's GraphQL `CheckRun.pendingDeploymentRequest` (`DeploymentRequest`).
 */

function checksReply(nodes: readonly object[]) {
  return data({
    repository: {
      pullRequest: {
        headRefOid: HEAD,
        commits: {
          nodes: [
            {
              commit: {
                statusCheckRollup: {
                  state: 'PENDING',
                  contexts: { pageInfo: { hasNextPage: false, endCursor: null }, nodes },
                },
              },
            },
          ],
        },
      },
    },
  })
}

const HELD = checkRun({
  databaseId: 201,
  name: 'deploy',
  status: 'WAITING',
  conclusion: null,
  pendingDeploymentRequest: { environment: { name: 'production' }, reviewers: { totalCount: 2 } },
})

describe('a GitHub job held for an environment reviewer', () => {
  it('reads as pending and says which environment it waits for', async () => {
    const { driver, requests } = githubDriver([checksReply([HELD])])
    const outcome = await driver.checks?.(TARGET)
    expect(outcome).toMatchObject({
      ok: true,
      value: {
        checks: [
          {
            id: 'check-run:201',
            status: 'pending',
            waitingOn: { kind: 'environment-review', environment: 'production' },
          },
        ],
      },
    })
    expect(graphqlBody(requests[0]).query).toContain('pendingDeploymentRequest')
  })

  it.each([
    // A wait timer with no reviewer ends on its own: the job runs.
    {
      what: 'a wait timer',
      run: {
        ...HELD,
        pendingDeploymentRequest: { environment: null, reviewers: { totalCount: 0 } },
      },
    },
    { what: 'a job GitHub runs', run: checkRun({ status: 'IN_PROGRESS', conclusion: null }) },
  ])('leaves $what without a wait', async ({ run }) => {
    const { driver } = githubDriver([checksReply([run])])
    const outcome = await driver.checks?.(TARGET)
    const check = outcome?.ok === true ? outcome.value.checks[0] : undefined
    expect(check).toMatchObject({ status: 'pending' })
    expect(check).not.toHaveProperty('waitingOn')
  })
})
