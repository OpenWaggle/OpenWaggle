import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SourceControlProvider } from '../../../ports/source-control-provider'
import type { GithubChangeRequestsApi } from '../github-change-requests/github-change-requests-module'
import { GITHUB_CHANGE_REQUESTS_UNAVAILABLE } from '../github-change-requests/github-change-requests-module'
import { getSourceControlProvider } from '../index'

const { loadGithubChangeRequests } = vi.hoisted(() => ({
  loadGithubChangeRequests: vi.fn<() => Promise<GithubChangeRequestsApi>>(),
}))

vi.mock('../github-change-requests/github-change-requests-module', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../github-change-requests/github-change-requests-module')
  >()),
  loadGithubChangeRequests,
}))

const REPOSITORY = {
  provider: 'gitlab',
  host: 'gitlab.com',
  owner: 'acme',
  repository: 'app',
} as const

function cliAdapter() {
  let account: string | null = null
  const adapter = fromPartial<SourceControlProvider>({
    id: 'gitlab',
    authStatus: vi.fn(async () => {
      account = 'dana'
      return {
        ok: true as const,
        status: { authenticated: true, account: 'dana', host: 'gitlab.com' },
      }
    }),
    listChangeRequests: vi.fn(async () => ({ ok: true as const, changeRequests: [] })),
    account: () => account,
  })
  return adapter
}

function moduleWith(adapter: SourceControlProvider) {
  const createCliSourceControlProvider = vi.fn(() => adapter)
  const api = fromPartial<GithubChangeRequestsApi>({ createCliSourceControlProvider })
  return { api, createCliSourceControlProvider }
}

beforeEach(() => {
  loadGithubChangeRequests.mockReset()
})

describe('the CLI-backed provider of a repository', () => {
  it('is built without loading the change-request module', () => {
    const provider = getSourceControlProvider('gitlab', REPOSITORY)

    expect(provider?.id).toBe('gitlab')
    expect(provider?.account()).toBeNull()
    expect(loadGithubChangeRequests).not.toHaveBeenCalled()
  })

  it('is none for a repository of another provider, and loads nothing', () => {
    expect(getSourceControlProvider('github', REPOSITORY)).toBeNull()
    expect(getSourceControlProvider(null, null)).toBeNull()
    expect(loadGithubChangeRequests).not.toHaveBeenCalled()
  })

  it('loads the module on its first call and builds the CLI adapter once', async () => {
    const adapter = cliAdapter()
    const { api, createCliSourceControlProvider } = moduleWith(adapter)
    loadGithubChangeRequests.mockResolvedValue(api)
    const options = { accountPreference: { preferredLogin: 'dana', remember: async () => {} } }
    const provider = getSourceControlProvider('gitlab', REPOSITORY, options)

    await expect(provider?.authStatus('/work')).resolves.toMatchObject({ ok: true })
    await expect(provider?.listChangeRequests('/work')).resolves.toEqual({
      ok: true,
      changeRequests: [],
    })

    expect(loadGithubChangeRequests).toHaveBeenCalledTimes(1)
    expect(createCliSourceControlProvider).toHaveBeenCalledTimes(1)
    expect(createCliSourceControlProvider).toHaveBeenCalledWith('gitlab', REPOSITORY, options)
    expect(adapter.authStatus).toHaveBeenCalledWith('/work')
    expect(provider?.account()).toBe('dana')
  })

  it('answers that the module could not load, and loads it again on the next call', async () => {
    const { api } = moduleWith(cliAdapter())
    loadGithubChangeRequests
      .mockRejectedValueOnce(new Error('missing file'))
      .mockRejectedValueOnce(new Error('missing file'))
      .mockResolvedValue(api)
    const provider = getSourceControlProvider('gitlab', REPOSITORY)

    await expect(provider?.authStatus('/work')).resolves.toEqual({
      ok: false,
      code: 'unknown',
      message: GITHUB_CHANGE_REQUESTS_UNAVAILABLE,
    })
    await expect(provider?.forkParent('/work')).resolves.toEqual({ ok: false })
    await expect(provider?.authStatus('/work')).resolves.toMatchObject({ ok: true })
    expect(loadGithubChangeRequests).toHaveBeenCalledTimes(3)
  })
})
