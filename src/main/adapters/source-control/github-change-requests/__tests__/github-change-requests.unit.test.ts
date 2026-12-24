import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { ChangeRequestRepositoryTarget } from '@shared/types/change-request-driver'
import { describe, expect, it, vi } from 'vitest'
import { TOKEN, json } from '../../github-api/__tests__/github-api-fake-server'
import type { GithubCredentialFor } from '../../github-driver/github-driver-context'
import { createGithubChangeRequests } from '../github-change-requests-api'
import { createChangeRequestService } from '../../../../services/source-control/change-request-service'
import {
  detail,
  fakeDriver,
  ok,
} from '../../../../services/source-control/__tests__/change-request-service-fixtures'
import {
  GITHUB_CHANGE_REQUESTS_UNAVAILABLE,
  lazyChangeRequestService,
} from '../github-change-requests-module'

const REPOSITORY: SourceControlRepositoryIdentity = {
  provider: 'github',
  host: 'github.com',
  owner: 'acme',
  repository: 'app',
}
const TARGET: ChangeRequestRepositoryTarget = { repository: REPOSITORY, workingPath: '/work' }

/** A fetch answering each request with the next reply, keeping every GraphQL body it was sent. */
function replying(...replies: Response[]) {
  const bodies: string[] = []
  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    bodies.push(typeof init.body === 'string' ? init.body : '')
    return replies.shift() ?? json({ message: 'no reply left' }, { status: 599 })
  })
  return { fetch, bodies }
}

function githubWith(fetch: ReturnType<typeof replying>['fetch'], credential: object = {}) {
  const asked: Parameters<GithubCredentialFor>[0][] = []
  const onUnauthorized = vi.fn()
  const credentialFor: GithubCredentialFor = async (input) => {
    asked.push(input)
    return { ok: true, token: TOKEN, account: 'octo', source: 'cli', ...credential }
  }
  const github = createGithubChangeRequests({ fetch, credentialFor, onUnauthorized })
  return { github, asked, onUnauthorized }
}

function branchReply(nodes: readonly object[]) {
  return json({ data: { repository: { pullRequests: { nodes } } } })
}

describe('the GitHub change-request module', () => {
  it("answers a branch with the repository's own request, never a fork's of the same name", async () => {
    const { fetch, bodies } = replying(
      branchReply([
        { number: 9, state: 'OPEN', headRepositoryOwner: { login: 'someone-else' } },
        { number: 4, state: 'MERGED', headRepositoryOwner: { login: 'acme' } },
      ]),
      json({ data: { repository: { pullRequest: null } } }),
    )
    const { github, asked } = githubWith(fetch)

    await github.driver.findForBranch?.(TARGET, 'feature')

    expect(JSON.parse(bodies[0] ?? '{}')).toMatchObject({
      operationName: 'BranchPullRequests',
      variables: { owner: 'acme', name: 'app', ref: 'feature' },
    })
    expect(JSON.parse(bodies[1] ?? '{}')).toMatchObject({ variables: { number: 4 } })
    expect(asked[0]).toEqual({ host: 'github.com', repository: REPOSITORY, operation: 'read' })
  })

  it("reads past a page of forks' requests of the same branch name to the repository's own", async () => {
    const forks = Array.from({ length: 20 }, (_, index) => ({
      number: 100 - index,
      state: 'OPEN',
      headRepositoryOwner: { login: `fork-${index}` },
    }))
    const { fetch, bodies } = replying(
      json({
        data: {
          repository: {
            pullRequests: { pageInfo: { hasNextPage: true, endCursor: 'c1' }, nodes: forks },
          },
        },
      }),
      branchReply([{ number: 4, state: 'OPEN', headRepositoryOwner: { login: 'acme' } }]),
      json({ data: { repository: { pullRequest: null } } }),
    )
    const { github } = githubWith(fetch)

    await github.driver.findForBranch?.(TARGET, 'patch-1')

    expect(JSON.parse(bodies[1] ?? '{}')).toMatchObject({ variables: { after: 'c1' } })
    expect(JSON.parse(bodies[2] ?? '{}')).toMatchObject({ variables: { number: 4 } })
  })

  it('says no request comes from a branch only when GitHub listed none of its own', async () => {
    const { github } = githubWith(replying(branchReply([])).fetch)

    await expect(github.driver.findForBranch?.(TARGET, 'feature')).resolves.toMatchObject({
      ok: false,
      code: 'no-change-request',
    })
  })

  it('reports a repository GitHub withheld for SAML as a refusal, not as no request', async () => {
    const { github } = githubWith(
      replying(
        json({
          data: { repository: null },
          errors: [
            {
              type: 'FORBIDDEN',
              path: ['repository'],
              message: 'Resource protected by organization SAML enforcement.',
            },
          ],
        }),
      ).fetch,
      { source: 'environment', environmentVariable: 'GH_TOKEN' },
    )

    const outcome = await github.driver.findForBranch?.(TARGET, 'feature')

    expect(outcome).toMatchObject({ ok: false })
    expect(outcome).not.toMatchObject({ code: 'no-change-request' })
  })

  it('names the account a token signs in as, and hands back a token GitHub refused', async () => {
    const { fetch } = replying(
      json({ data: { viewer: { login: 'octo' } } }),
      json({ message: 'Bad credentials' }, { status: 401 }),
    )
    const { github, onUnauthorized } = githubWith(fetch)

    await expect(github.tokenLogin('github.com', TOKEN)).resolves.toEqual({
      ok: true,
      login: 'octo',
    })
    const refused = await github.tokenLogin('github.com', TOKEN)

    expect(refused).toEqual({
      ok: false,
      message: 'GitHub did not accept this token. It may be incomplete, expired or revoked.',
    })
    expect(JSON.stringify(refused)).not.toContain(TOKEN)
    expect(onUnauthorized).toHaveBeenCalledWith('github.com', TOKEN)
  })

  it('builds the service on its first call, and answers a failure while it cannot', async () => {
    const service = createChangeRequestService({
      drivers: [fakeDriver({ summary: async () => ok(detail()) })],
    })
    const build = vi
      .fn<() => Promise<typeof service>>()
      .mockRejectedValueOnce(new Error('missing file'))
      .mockResolvedValue(service)
    const lazy = lazyChangeRequestService(build)
    const reads: unknown[] = []
    lazy.onRead((read) => reads.push(read))
    lazy.invalidateAll()
    // Not known before the service is built: a background reader asks it then.
    expect(lazy.readsWithoutCheckout('github')).toBeNull()
    expect(build).not.toHaveBeenCalled()

    await expect(lazy.summary({ repository: REPOSITORY, number: 7 })).resolves.toEqual({
      ok: false,
      code: 'unknown',
      message: GITHUB_CHANGE_REQUESTS_UNAVAILABLE,
    })
    // A failed load is not kept: the next call builds the service, and a listener added before
    // it hears the read.
    await expect(lazy.summary({ repository: REPOSITORY, number: 7 })).resolves.toMatchObject({
      ok: true,
    })
    expect(reads).toEqual([{ kind: 'summary', value: detail() }])
    expect(lazy.readsWithoutCheckout('github')).toBe(true)
  })

  it('says before a write that the module cannot load, so a create fails before its push', async () => {
    const lazy = lazyChangeRequestService(async () => {
      throw new Error('missing file')
    })

    await expect(lazy.ready()).resolves.toEqual({
      ok: false,
      code: 'unknown',
      message: GITHUB_CHANGE_REQUESTS_UNAVAILABLE,
    })
    expect(GITHUB_CHANGE_REQUESTS_UNAVAILABLE).not.toContain('GitHub')
  })
})
