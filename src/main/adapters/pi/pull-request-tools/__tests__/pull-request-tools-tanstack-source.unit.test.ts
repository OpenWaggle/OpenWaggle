import { describe, expect, it, vi } from 'vitest'
import { attentionNextStep } from '../../source-control-tool-guidance'
import { GITHUB_REPOSITORY, pullRequestToolsHarness } from './pull-request-tools.test-harness'

const SOURCE = {
  ...GITHUB_REPOSITORY,
  provider: 'tanstack-source' as const,
  host: 'source.tanstack.com',
}

describe('the pull request tools on TanStack Source', () => {
  // pull-request-tool-target.ts refused every TanStack Source address before it asked the
  // settings which provider runs the host.
  it('takes a TanStack Source address and says the host has no driver yet', async () => {
    const { run, driver, backend } = pullRequestToolsHarness({ resolveRemote: () => SOURCE })

    const result = await run('pull_request_read', {
      url: 'https://source.tanstack.com/@acme/app/pull/3',
    })

    expect(backend.resolveRemoteRepository).toHaveBeenCalledWith(
      expect.any(String),
      'https://source.tanstack.com/acme/app.git',
    )
    expect(result).toMatchObject({
      isError: true,
      text: expect.stringContaining(
        'OpenWaggle cannot read TanStack Source requests on source.tanstack.com yet.',
      ),
    })
    expect(driver.detail).not.toHaveBeenCalled()
  })
})

const SOURCE_URL = 'https://source.tanstack.com/@acme/app/pull/3'
const GITLAB = { ...GITHUB_REPOSITORY, provider: 'gitlab' as const, host: 'gitlab.com' }
const HEAD = 'abc1234'

describe('the pull request tools on the hosts of every provider', () => {
  it('reads a TanStack Source request through its driver', async () => {
    const { run, driver } = pullRequestToolsHarness({
      resolveRemote: () => SOURCE,
      driver: { id: 'tanstack-source' },
    })

    const result = await run('pull_request_read', { url: SOURCE_URL })

    expect(result.isError).toBe(false)
    expect(driver.detail).toHaveBeenCalledWith(
      expect.objectContaining({ repository: SOURCE, number: 3 }),
    )
  })

  it('refuses to turn on auto-merge where TanStack Source can only turn it off', async () => {
    const { run, authorize, driver } = pullRequestToolsHarness({
      resolveRemote: () => SOURCE,
      driver: { id: 'tanstack-source' },
      capabilities: { actions: ['merge', 'disable-auto-merge'], mergeMethods: ['merge'] },
    })

    const result = await run('pull_request_merge', {
      url: SOURCE_URL,
      action: 'enable-auto-merge',
      expectedHeadCommit: HEAD,
    })

    expect(result).toMatchObject({
      isError: true,
      text: 'OpenWaggle cannot turn on auto-merge on source.tanstack.com: TanStack Source does not offer it.',
    })
    expect(authorize).not.toHaveBeenCalled()
    expect(driver.runAction).not.toHaveBeenCalled()
  })

  // The real TanStack Source driver declares editBase (moved live, 27 Dec 2026); this one does not.
  it("refuses a new base where the driver's flags leave it out", async () => {
    const { run, authorize } = pullRequestToolsHarness({
      resolveRemote: () => SOURCE,
      driver: { id: 'tanstack-source', update: vi.fn() },
      capabilities: { edit: true, editBase: false },
    })

    const result = await run('pull_request_update', { url: SOURCE_URL, base: 'release' })

    expect(result).toMatchObject({
      isError: true,
      text: 'OpenWaggle cannot move pull requests to another base branch on source.tanstack.com: TanStack Source does not offer it.',
    })
    expect(authorize).not.toHaveBeenCalled()
  })

  // pull-request-tool-respond.ts answered only the action it did.
  it('tells the agent when TanStack Source holds its comment for a maintainer', async () => {
    const notice = 'TanStack Source holds this comment for a maintainer to review.'
    const { run } = pullRequestToolsHarness({
      resolveRemote: () => SOURCE,
      driver: {
        id: 'tanstack-source',
        comment: vi.fn(async () => ({ ok: true as const, value: null, notice })),
      },
    })

    const result = await run('pull_request_respond', {
      url: SOURCE_URL,
      action: 'comment',
      body: 'Done.',
    })

    expect(result.isError).toBe(false)
    expect(result.text).toContain(notice)
  })

  it('refuses to request changes where GitLab reviews only approve or comment', async () => {
    const { run, authorize } = pullRequestToolsHarness({
      resolveRemote: () => GITLAB,
      driver: { id: 'gitlab', submitReview: vi.fn() },
      capabilities: { reviewVerdicts: ['comment', 'approve'] },
    })

    const result = await run('pull_request_review', {
      url: 'https://gitlab.com/acme/app/-/merge_requests/3',
      verdict: 'request-changes',
      body: 'Please split this.',
    })

    expect(result).toMatchObject({
      isError: true,
      text: 'OpenWaggle cannot request changes in a review on gitlab.com: GitLab does not offer it.',
    })
    expect(authorize).not.toHaveBeenCalled()
  })
})

describe('the sign-in step the agent passes on for TanStack Source', () => {
  it('names a saved token, SRC_TOKEN and the src sign-in, in that order', () => {
    const step = attentionNextStep({
      kind: 'not-signed-in',
      provider: 'tanstack-source',
      host: 'source.tanstack.com',
      cli: 'src',
      environmentTokenIgnored: false,
      ignoredTokenVariables: [],
    })

    expect(step).toContain(
      'OpenWaggle uses a token saved in Settings > Connections > Source control, then SRC_TOKEN for the default TanStack Source host, then the src sign-in',
    )
    expect(step).not.toContain('the CLI must hold the sign-in')
  })
})
