import * as Redacted from 'effect/Redacted'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadGithubChangeRequests } from '../../../adapters/source-control/github-change-requests/github-change-requests-module'
import { GITLAB_CHANGE_REQUEST_CAPABILITIES } from '../../../adapters/source-control/gitlab-driver/gitlab-capabilities'
import { TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES } from '../../../adapters/source-control/tanstack-source-driver/tanstack-source-capabilities'
import { createChangeRequest } from '../change-request-provider'
import {
  changeRequestService,
  configureChangeRequestDrivers,
  githubCredentialFor,
  liveChangeRequestDrivers,
} from '../change-request-service-runtime'
import {
  type ChangeRequestNotice,
  installChangeRequestNoticeListener,
} from '../found-change-request-listener'
import type { ProviderCredentialRequest, ProviderCredentialResult } from '../provider-credential'
import { detail, fakeDriver, ok, REPOSITORY } from './change-request-service-fixtures'

const TOKEN = 'test-token-value'

function resolving(result: ProviderCredentialResult) {
  const asked: ProviderCredentialRequest[] = []
  const resolve = vi.fn(async (request: ProviderCredentialRequest) => {
    asked.push(request)
    return result
  })
  return { resolve, asked }
}

afterEach(() => configureChangeRequestDrivers(null))

describe("the Session Host's change-request drivers", () => {
  it('serves GitHub with the API driver, and TanStack Source and GitLab with their own drivers', async () => {
    const [github, tanstackSource, gitlab, ...rest] = await liveChangeRequestDrivers(
      await loadGithubChangeRequests(),
    )

    expect(rest).toEqual([])
    expect(github?.id).toBe('github')
    // Only the API driver reads a whole host and the files of a request.
    expect(github?.capabilities).toMatchObject({
      hostWideList: true,
      diff: true,
      branchLookup: true,
    })
    // Each registered by its declared capabilities; its module loads on the first call.
    expect(tanstackSource?.id).toBe('tanstack-source')
    expect(tanstackSource?.capabilities).toEqual(TANSTACK_SOURCE_CHANGE_REQUEST_CAPABILITIES)
    expect(gitlab?.id).toBe('gitlab')
    expect(gitlab?.capabilities).toEqual(GITLAB_CHANGE_REQUEST_CAPABILITIES)
    // Not the glab CLI driver, which needed a checkout for every read.
    expect(gitlab?.needsCheckout).toBeUndefined()
  })
})

describe("the GitHub driver's credential", () => {
  it('asks the resolver for the operation and repository, and unwraps the token only here', async () => {
    const { resolve, asked } = resolving({
      ok: true,
      credential: {
        provider: 'github',
        host: 'github.com',
        token: Redacted.make(TOKEN),
        source: 'cli',
        account: 'octo',
        environmentVariable: null,
        fellBackFrom: 'octo-work',
      },
    })

    const credential = await githubCredentialFor(resolve)({
      host: 'github.com',
      repository: REPOSITORY,
      operation: 'write',
    })

    expect(asked).toEqual([
      { provider: 'github', host: 'github.com', operation: 'write', repository: 'acme/app' },
    ])
    expect(credential).toEqual({
      ok: true,
      token: TOKEN,
      account: 'octo',
      source: 'cli',
      fellBackFrom: 'octo-work',
    })
  })

  it('names the variable an environment token came from, and asks host-wide without a repository', async () => {
    const { resolve, asked } = resolving({
      ok: true,
      credential: {
        provider: 'github',
        host: 'github.com',
        token: Redacted.make(TOKEN),
        source: 'environment',
        account: null,
        environmentVariable: 'GH_TOKEN',
        fellBackFrom: null,
      },
    })

    const credential = await githubCredentialFor(resolve)({
      host: 'github.com',
      repository: null,
      operation: 'read',
    })

    expect(asked).toEqual([{ provider: 'github', host: 'github.com', operation: 'read' }])
    expect(credential).toMatchObject({ source: 'environment', environmentVariable: 'GH_TOKEN' })
  })

  it('names the account of a saved or environment token, and never fails a read without it', async () => {
    const environment = resolving({
      ok: true,
      credential: {
        provider: 'github',
        host: 'github.com',
        token: Redacted.make(TOKEN),
        source: 'environment',
        account: null,
        environmentVariable: 'GH_TOKEN',
        fellBackFrom: null,
      },
    })
    const nameToken = vi.fn(async () => 'jdoe')
    const request = { host: 'github.com', repository: REPOSITORY, operation: 'read' } as const

    await expect(
      githubCredentialFor(environment.resolve, nameToken)(request),
    ).resolves.toMatchObject({ ok: true, source: 'environment', account: 'jdoe' })
    expect(nameToken).toHaveBeenCalledWith('github.com', TOKEN)
    await expect(
      githubCredentialFor(environment.resolve, async () => {
        throw new Error('offline')
      })(request),
    ).resolves.toMatchObject({ ok: true, source: 'environment', account: null })
  })

  it('passes the gh account a read is tried as on to the resolver', async () => {
    const { resolve, asked } = resolving({
      ok: false,
      code: 'not-authenticated',
      message: 'gh has no account work for github.com.',
      source: 'cli',
      account: 'work',
    })

    await githubCredentialFor(resolve)({
      host: 'github.com',
      repository: REPOSITORY,
      operation: 'read',
      account: 'work',
    })

    expect(asked).toEqual([
      {
        provider: 'github',
        host: 'github.com',
        operation: 'read',
        repository: 'acme/app',
        account: 'work',
      },
    ])
  })

  it("keeps the resolver's message and attention when it has no credential", async () => {
    const attention = {
      kind: 'not-signed-in',
      provider: 'github',
      host: 'github.com',
      cli: 'gh',
      environmentTokenIgnored: false,
      ignoredTokenVariables: [],
    } as const
    const { resolve } = resolving({
      ok: false,
      code: 'not-authenticated',
      message: 'gh has no account octo-work for github.com.',
      attention,
      source: 'cli',
      account: 'octo-work',
    })

    await expect(
      githubCredentialFor(resolve)({
        host: 'github.com',
        repository: REPOSITORY,
        operation: 'write',
      }),
    ).resolves.toEqual({
      ok: false,
      code: 'not-authenticated',
      message: 'gh has no account octo-work for github.com.',
      attention,
    })
  })
})

describe('creating a change request', () => {
  it('goes through the service, answers the CLI-era shape and reports what it created', async () => {
    const created = detail({
      title: 'Ship it',
      url: 'https://github.com/acme/app/pull/9',
      number: 9,
    })
    const create = vi.fn(async () => ok(created))
    configureChangeRequestDrivers([fakeDriver({ create }, { create: true })])
    const notices: ChangeRequestNotice[] = []
    const release = installChangeRequestNoticeListener((notice) => notices.push(notice))

    try {
      const result = await createChangeRequest(REPOSITORY, '/work', {
        title: 'Ship it',
        body: '',
        baseRef: 'main',
        headRef: 'fix',
        draft: false,
      })

      expect(result).toEqual({
        ok: true,
        changeRequest: {
          title: 'Ship it',
          url: 'https://github.com/acme/app/pull/9',
          baseRef: 'main',
          headRef: 'fix',
          state: 'open',
        },
      })
      expect(create).toHaveBeenCalledTimes(1)
      expect(notices).toContainEqual({ kind: 'read', read: { kind: 'summary', value: created } })
    } finally {
      release()
    }
  })
})

describe('following linked change requests', () => {
  it('does not read a request again after an action that answered it', async () => {
    const summary = vi.fn(async () => ok(detail()))
    configureChangeRequestDrivers([fakeDriver({ summary })])
    const notices: ChangeRequestNotice[] = []
    const release = installChangeRequestNoticeListener((notice) => notices.push(notice))

    try {
      await changeRequestService().runAction(
        { repository: REPOSITORY, number: 7 },
        { action: 'merge', method: 'squash', expectedHeadCommit: 'abc' },
      )
      expect(notices.map((notice) => notice.kind)).toEqual(['read'])
      expect(summary).not.toHaveBeenCalled()
    } finally {
      release()
    }
  })
})
