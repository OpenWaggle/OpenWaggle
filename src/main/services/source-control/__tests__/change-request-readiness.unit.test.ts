import { fromAny } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import { GITHUB_CHANGE_REQUESTS_UNAVAILABLE } from '../../../adapters/source-control/github-change-requests/github-change-requests-module'

const { ready } = vi.hoisted(() => ({ ready: vi.fn() }))

vi.mock('../change-request-service-runtime', () => ({
  changeRequestService: () => ({ ready }),
}))

const { changeRequestReadiness } = await import('../change-request-provider')

const GITLAB = { provider: 'gitlab', host: 'gitlab.com', owner: 'acme', repository: 'app' } as const

// A GitLab create goes through the lazily loaded service: a module that cannot load must fail the
// preflight, before the stacked action commits and pushes.
describe('the GitLab create preflight', () => {
  it('fails when the change-request module cannot load, without asking glab', async () => {
    ready.mockResolvedValue({
      ok: false,
      code: 'unknown',
      message: GITHUB_CHANGE_REQUESTS_UNAVAILABLE,
    })
    const authStatus = vi.fn()

    await expect(
      changeRequestReadiness(
        fromAny({
          provider: { authStatus },
          info: { id: 'gitlab', host: 'gitlab.com' },
          repository: GITLAB,
        }),
        '/work',
      ),
    ).resolves.toEqual({ ok: false, code: 'unknown', message: GITHUB_CHANGE_REQUESTS_UNAVAILABLE })
    expect(authStatus).not.toHaveBeenCalled()
  })
})
