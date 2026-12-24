import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import { describe, expect, it, vi } from 'vitest'
import { json, quotaHeaders, T0 } from '../../github-api/__tests__/github-api-fake-server'
import { detailRow } from '../../github-driver/__tests__/github-driver-fixtures'
import type { GithubCredentialFor } from '../../github-driver/github-driver-context'
import type { GithubCliAccount } from '../github-account-reads'
import { createGithubChangeRequests } from '../github-change-requests-api'

/*
 * ADR 0048 on the GitHub API path: a read the active gh account cannot see is tried again as each
 * other account gh holds, and the account that could is remembered; a write never moves on, and a
 * saved token is host-wide.
 */

const REPOSITORY: SourceControlRepositoryIdentity = {
  provider: 'github',
  host: 'github.com',
  owner: 'acme',
  repository: 'app',
}
const TARGET: ChangeRequestTarget = { repository: REPOSITORY, number: 7, workingPath: '/work' }
const HEAD = 'a'.repeat(40)

type Driver = ReturnType<typeof createGithubChangeRequests>['driver']

const ACCOUNTS: readonly GithubCliAccount[] = [
  { login: 'me-personal', active: true },
  { login: 'me-work', active: false },
]
const TOKENS: Readonly<Record<string, string>> = {
  'me-personal': 'gho_personal000000000000000000000000000',
  'me-work': 'gho_work0000000000000000000000000000000',
}

const notVisible = () => json({ data: { repository: null } })
const defaultBranch = () => json({ data: { repository: { defaultBranchRef: { name: 'main' } } } })
const rateLimited = () =>
  json(
    { data: null, errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded.' }] },
    {
      headers: quotaHeaders({
        resource: 'graphql',
        limit: 5000,
        remaining: 0,
        resetAt: T0 + 60_000,
      }),
    },
  )

/** GitHub answering by token: each token's reply, and the tokens it was sent, in order. */
function githubByToken(replies: Readonly<Record<string, () => Response>>) {
  const sentWith: string[] = []
  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    const token = new Headers(init.headers).get('authorization')?.replace(/^\S+\s+/u, '') ?? ''
    sentWith.push(token)
    return replies[token]?.() ?? json({ message: 'unexpected token' }, { status: 599 })
  })
  return { fetch, sentWith }
}

/** A resolver over gh's two accounts, or a saved token when `saved` is set. */
function credentialFor(saved: string | null = null) {
  const asked: Parameters<GithubCredentialFor>[0][] = []
  const resolve: GithubCredentialFor = async (input) => {
    asked.push(input)
    if (saved !== null) return { ok: true, token: saved, account: null, source: 'settings' }
    const login = input.account ?? 'me-personal'
    return { ok: true, token: TOKENS[login] ?? '', account: login, source: 'cli' }
  }
  return { resolve, asked }
}

function github(input: {
  readonly replies: Readonly<Record<string, () => Response>>
  readonly saved?: string
}) {
  const server = githubByToken(input.replies)
  const credential = credentialFor(input.saved ?? null)
  const rememberAccount = vi.fn(async () => undefined)
  const changeRequests = createGithubChangeRequests({
    fetch: server.fetch,
    credentialFor: credential.resolve,
    onUnauthorized: vi.fn(),
    accounts: { cliAccounts: async () => ACCOUNTS, rememberAccount },
  })
  return { driver: changeRequests.driver, server, credential, rememberAccount }
}

describe('reading GitHub as the gh account that can see the repository', () => {
  it('tries the next gh account when the active one cannot see the repository, remembers it and names it', async () => {
    const { driver, server, credential, rememberAccount } = github({
      replies: {
        [TOKENS['me-personal'] ?? '']: notVisible,
        [TOKENS['me-work'] ?? '']: defaultBranch,
      },
    })

    const outcome = await driver.defaultBranch?.(TARGET)

    expect(outcome).toEqual({ ok: true, value: 'main', account: 'me-work' })
    expect(server.sentWith).toEqual([TOKENS['me-personal'], TOKENS['me-work']])
    expect(credential.asked.map((asked) => asked.account)).toEqual([undefined, 'me-work'])
    expect(rememberAccount).toHaveBeenCalledWith(REPOSITORY, 'me-work')
  })

  it('finds a branch request with the next account when the active one cannot see the repository', async () => {
    const hidden = () =>
      json({
        data: { repository: null },
        errors: [{ type: 'NOT_FOUND', path: ['repository'], message: 'Could not resolve.' }],
      })
    const branch = () =>
      json({
        data: {
          repository: {
            pullRequests: {
              nodes: [{ number: 7, state: 'OPEN', headRepositoryOwner: { login: 'acme' } }],
            },
            pullRequest: null,
          },
        },
      })
    const { driver, server } = github({
      replies: { [TOKENS['me-personal'] ?? '']: hidden, [TOKENS['me-work'] ?? '']: branch },
    })

    await driver.findForBranch?.(TARGET, 'feature')

    // The work account found the branch's request, so it went on to read that request.
    expect(server.sentWith).toEqual([TOKENS['me-personal'], TOKENS['me-work'], TOKENS['me-work']])
  })

  it('does not ask another account for something the repository lacks', async () => {
    const empty = () => json({ data: { repository: { defaultBranchRef: null } } })
    const { driver, server } = github({
      replies: { [TOKENS['me-personal'] ?? '']: empty, [TOKENS['me-work'] ?? '']: defaultBranch },
    })

    const outcome = await driver.defaultBranch?.(TARGET)

    expect(outcome).toMatchObject({ ok: false })
    expect(server.sentWith).toEqual([TOKENS['me-personal']])
  })

  it('remembers the active account that read the repository, so a later write is pinned to it', async () => {
    const { driver, rememberAccount } = github({
      replies: { [TOKENS['me-personal'] ?? '']: defaultBranch },
    })

    await driver.defaultBranch?.(TARGET)

    expect(rememberAccount).toHaveBeenCalledWith(REPOSITORY, 'me-personal')
  })

  it('names every account tried when none can see the repository', async () => {
    const { driver, server } = github({
      replies: { [TOKENS['me-personal'] ?? '']: notVisible, [TOKENS['me-work'] ?? '']: notVisible },
    })

    const outcome = await driver.defaultBranch?.(TARGET)

    expect(outcome).toMatchObject({
      ok: false,
      code: 'not-found',
      attention: { kind: 'no-account-access', accounts: ['me-personal', 'me-work'] },
    })
    expect(server.sentWith).toHaveLength(2)
  })

  it('never tries a write as another account', async () => {
    const { driver, server, credential } = github({
      replies: {
        [TOKENS['me-personal'] ?? '']: notVisible,
        [TOKENS['me-work'] ?? '']: defaultBranch,
      },
    })

    const outcome = await driver.runAction?.(TARGET, { action: 'close' })

    expect(outcome?.ok).toBe(false)
    expect(server.sentWith).toEqual([TOKENS['me-personal']])
    expect(credential.asked).toEqual([
      { host: 'github.com', repository: REPOSITORY, operation: 'write' },
    ])
  })

  it('never tries another account with a saved token, which is host-wide', async () => {
    const saved = 'settings-token-value'
    const { driver, server, rememberAccount } = github({
      replies: { [saved]: notVisible },
      saved,
    })

    const outcome = await driver.defaultBranch?.(TARGET)

    expect(outcome).toMatchObject({ ok: false, code: 'not-found' })
    expect(outcome?.ok === false && outcome.message).toContain('the token saved in Settings')
    expect(server.sentWith).toEqual([saved])
    expect(rememberAccount).not.toHaveBeenCalled()
  })

  it('does not move on from a rate limit, which another account would only multiply', async () => {
    const { driver, server } = github({
      replies: {
        [TOKENS['me-personal'] ?? '']: rateLimited,
        [TOKENS['me-work'] ?? '']: defaultBranch,
      },
    })

    const outcome = await driver.defaultBranch?.(TARGET)

    expect(outcome).toMatchObject({ ok: false, code: 'rate-limited' })
    expect(server.sentWith).toEqual([TOKENS['me-personal']])
  })

  it('reads that prepare a write use only the write credential', async () => {
    const { driver, server, credential } = github({
      replies: {
        [TOKENS['me-personal'] ?? '']: notVisible,
        [TOKENS['me-work'] ?? '']: defaultBranch,
      },
    })

    await driver.defaultBranch?.({ ...TARGET, preparesWrite: true })

    expect(server.sentWith).toEqual([TOKENS['me-personal']])
    expect(credential.asked).toEqual([
      { host: 'github.com', repository: REPOSITORY, operation: 'write' },
    ])
  })

  // github-account-reads.ts spread `...plain` for these four, so they never tried another account.
  it.each([
    ['commits', (driver: Driver) => driver.commits?.(TARGET, null)],
    [
      'diffFilesAtCommit',
      (driver: Driver) => driver.diffFilesAtCommit?.(TARGET, { headCommit: HEAD, cursor: null }),
    ],
    [
      'filePatchAtCommit',
      (driver: Driver) => driver.filePatchAtCommit?.(TARGET, { path: 'a.ts', headCommit: HEAD }),
    ],
    [
      'image',
      (driver: Driver) =>
        driver.image?.(TARGET, { source: 'https://github.com/x.png', subjectId: null }),
    ],
  ])(
    'tries %s as the next gh account when the active one cannot see the repository',
    async (_name, read) => {
      const hidden = () => json({ message: 'Not Found' }, { status: 404 })
      const { driver, server } = github({
        replies: { [TOKENS['me-personal'] ?? '']: hidden, [TOKENS['me-work'] ?? '']: hidden },
      })

      await read(driver)

      expect(server.sentWith.at(0)).toBe(TOKENS['me-personal'])
      expect(server.sentWith).toContain(TOKENS['me-work'])
    },
  )
})

// github-change-request-driver.ts made a node-id cache per driver, and the retrying driver makes a
// driver per read attempt, so the driver that wrote never had the id a read had found.
describe('a write after a read, through the account-retrying driver', () => {
  it('names the pull request by the id the read found: one request for the write', async () => {
    const operations: string[] = []
    const replies = [
      () => json({ data: { repository: { pullRequest: detailRow() } } }),
      () => json({ data: { updatePullRequest: { clientMutationId: null } } }),
    ]
    const changeRequests = createGithubChangeRequests({
      fetch: async (_url, init) => {
        operations.push(JSON.parse(typeof init.body === 'string' ? init.body : '{}').operationName)
        return replies.shift()?.() ?? json({ message: 'no reply' }, { status: 599 })
      },
      credentialFor: credentialFor().resolve,
      onUnauthorized: vi.fn(),
      accounts: {
        cliAccounts: async () => ACCOUNTS,
        rememberAccount: vi.fn(async () => undefined),
      },
    })

    await changeRequests.driver.detail(TARGET)
    const outcome = await changeRequests.driver.update?.(TARGET, { title: 'Better title' })

    expect(outcome).toMatchObject({ ok: true })
    expect(operations).toEqual(['PullRequestDetail', 'UpdatePullRequest'])
  })
})
