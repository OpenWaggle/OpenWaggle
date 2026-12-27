import { SessionId } from '@shared/types/brand'
import type { SessionChangeRequestWatch } from '@shared/types/linked-change-request'
import { describe, expect, it, vi } from 'vitest'
import {
  detail,
  ok,
} from '../../../../services/source-control/__tests__/change-request-service-fixtures'
import {
  GITHUB_REPOSITORY,
  parsed,
  pullRequestToolsHarness,
} from './pull-request-tools.test-harness'

/*
 * The request a tool answers about, as its host writes it, and the provider that hosts it: a
 * GitLab merge request is `!3`, where GitHub and TanStack Source write `#3`, and the agent learns
 * which noun to use without guessing from the address.
 */

const GITLAB = { ...GITHUB_REPOSITORY, provider: 'gitlab' as const, host: 'gitlab.com' }
const GITLAB_URL = 'https://gitlab.com/acme/app/-/merge_requests/3'
const HEAD = 'abc1234'

function onGitlab() {
  return pullRequestToolsHarness({
    resolveRemote: () => GITLAB,
    sessionRepository: GITLAB,
    capabilities: { create: true, checks: true, checkLogs: true },
    driver: {
      id: 'gitlab',
      detail: async () => ok(detail({ headCommit: HEAD })),
      create: async () => ok(detail({ number: 3 })),
      list: async () => ok({ items: [detail({ number: 3 })], nextCursor: null }),
      checkLogs: async () => ok([]),
    },
  })
}

function watchOn(provider: SessionChangeRequestWatch['identity']['provider'], number: number) {
  const watch: SessionChangeRequestWatch = {
    sessionId: SessionId('session-1'),
    key: `${String(provider)}/${String(number)}`,
    identity: {
      url: GITLAB_URL,
      provider,
      host: 'gitlab.com',
      owner: 'acme',
      repository: 'app',
      number,
    },
    watch: { until: 'closed', startedBy: 'agent-tool', startedAt: 1_000, checksRunning: false },
  }
  return watch
}

function listing(watches: readonly SessionChangeRequestWatch[]) {
  return pullRequestToolsHarness({
    watches: { start: vi.fn(), stop: vi.fn(), list: vi.fn(async () => watches) },
  })
}

describe('the provider and sign of the request a tool answers about', () => {
  it('writes a GitLab merge request with ! and names gitlab', async () => {
    const { run } = onGitlab()

    const result = await run('pull_request_read', { url: GITLAB_URL })

    expect(parsed(result)).toMatchObject({ request: 'acme/app!3', provider: 'gitlab' })
  })

  it('names a GitLab merge request with ! when its head moved', async () => {
    const { run } = onGitlab()

    const result = await run('pull_request_merge', {
      url: GITLAB_URL,
      expectedHeadCommit: 'fffffff',
    })

    expect(result).toMatchObject({
      isError: true,
      text: expect.stringContaining('The head of acme/app!3 is abc1234, not fffffff'),
    })
  })

  it('keeps # and names github for a GitHub pull request', async () => {
    const { run } = pullRequestToolsHarness()

    const result = await run('pull_request_read', { number: 7 })

    expect(parsed(result)).toMatchObject({ request: 'acme/app#7', provider: 'github' })
  })

  it('names gitlab and the new merge request in a create answer', async () => {
    const { run } = onGitlab()

    const result = await run('pull_request_create', { title: 'Fix' })

    expect(parsed(result)).toMatchObject({ request: 'acme/app!3', provider: 'gitlab' })
  })

  it('names gitlab in a list answer and a check logs answer', async () => {
    const { run } = onGitlab()

    const list = await run('pull_request_list', {})
    const logs = await run('pull_request_checks', { number: 3, action: 'logs', checkIds: ['c1'] })

    expect(parsed(list)).toMatchObject({ provider: 'gitlab' })
    expect(parsed(logs)).toMatchObject({ request: 'acme/app!3', provider: 'gitlab' })
  })

  it('names each watched request, and the provider all the watches share', async () => {
    const { run } = listing([watchOn('gitlab', 3), watchOn('gitlab', 4)])

    const result = await run('pull_request_watch', { action: 'list' })

    expect(parsed(result)).toMatchObject({
      provider: 'gitlab',
      watches: [
        { request: 'acme/app!3', provider: 'gitlab' },
        { request: 'acme/app!4', provider: 'gitlab' },
      ],
    })
  })

  it('names no provider for watches on two providers, or a watch on an unknown host', async () => {
    const mixed = await listing([watchOn('gitlab', 3), watchOn('github', 4)]).run(
      'pull_request_watch',
      { action: 'list' },
    )
    const unknown = await listing([watchOn(null, 5)]).run('pull_request_watch', { action: 'list' })

    expect(parsed(mixed)).not.toHaveProperty('provider')
    expect(parsed(unknown)).not.toHaveProperty('provider')
    expect(parsed(unknown)).not.toHaveProperty('watches.0.request')
  })

  it("asks for a GitLab write in GitLab's words, under an unchanged key", async () => {
    const { run, authorize } = onGitlab()

    await run('pull_request_respond', { url: GITLAB_URL, action: 'comment', body: 'Looks good.' })
    await run('pull_request_create', { title: 'Fix' })

    expect(authorize).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        title: 'Allow a merge request change?',
        message: expect.stringContaining('comment on gitlab.com/acme/app!3'),
        scopeKey: expect.objectContaining({
          requester: 'Merge requests',
          resource: 'comment:gitlab.com/acme/app#3',
        }),
      }),
    )
    expect(authorize).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        title: 'Allow a merge request change?',
        message: expect.stringContaining('open a merge request in gitlab.com/acme/app'),
        scopeKey: expect.objectContaining({ resource: 'create:gitlab.com/acme/app' }),
      }),
    )
    expect(authorize).toHaveBeenCalledTimes(2)
  })

  // The card's words go into its templates before the names (pull-request-authorization.ts,
  // worded()), so a head branch named like a placeholder reads as it is.
  it('names a head branch called {noun} as it is', async () => {
    const { run, authorize } = onGitlab()

    await run('pull_request_create', { title: 'Fix', head: '{noun}' })

    expect(authorize).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining(
          'open a merge request in gitlab.com/acme/app from {noun},',
        ),
      }),
    )
  })
})
