import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { configureIssueTrackerDrivers } from '../../../../services/source-control/issue-tracker-service-runtime'
import { makeIssueToolSetup, SAMPLE_ISSUE } from './issue-tools.test-harness'

afterEach(() => {
  configureIssueTrackerDrivers(null)
})

describe('issue_watch', () => {
  it('watches an issue by its canonical address, asking nobody even under Ask for Approval', async () => {
    const { callTool, watches, authorize } = makeIssueToolSetup({ mode: 'ask-for-approval' })

    const result = await callTool('issue_watch', { number: 42 })

    expect(watches.start).toHaveBeenCalledWith('session-1', SAMPLE_ISSUE.url)
    expect(result.details).toMatchObject({
      watching: true,
      status: 'started',
      issue: 'acme/widgets#42',
      state: 'open',
    })
    expect(result.text).toContain('Finish your turn: do not poll, sleep or wait')
    expect(authorize).not.toHaveBeenCalled()
  })

  it('starts on an issue already closed, since a reopen is news', async () => {
    const { callTool, watches, driver } = makeIssueToolSetup({
      resolveRemoteRepository: async () => ({
        repository: {
          provider: 'github',
          host: 'github.com',
          owner: 'acme',
          repository: 'widgets',
        },
        source: 'user-choice',
      }),
    })
    vi.mocked(driver.detail).mockResolvedValue({
      ok: true,
      value: { ...SAMPLE_ISSUE, state: 'closed' },
    })

    const result = await callTool('issue_watch', { url: SAMPLE_ISSUE.url, action: 'start' })

    expect(watches.start).toHaveBeenCalledOnce()
    expect(result.details).toMatchObject({ watching: true, state: 'closed' })
  })

  it("stops a watch and lists the Session's watches", async () => {
    const { callTool, watches } = makeIssueToolSetup()
    watches.list.mockResolvedValue([
      fromPartial({
        identity: {
          tracker: 'github',
          host: 'github.com',
          owner: 'acme',
          repository: 'widgets',
          number: 42,
          url: SAMPLE_ISSUE.url,
        },
        snapshot: { state: 'open' },
        watch: { startedBy: 'agent-tool', startedAt: 1_000, lastReadAt: 2_000 },
      }),
    ])

    expect((await callTool('issue_watch', { number: 42, action: 'stop' })).details).toMatchObject({
      watching: false,
      status: 'stopped',
    })
    expect(watches.stop).toHaveBeenCalledWith('session-1', SAMPLE_ISSUE.url)

    const listed = await callTool('issue_watch', { action: 'list' })
    expect(listed.details).toMatchObject({
      watches: [
        {
          url: SAMPLE_ISSUE.url,
          issue: 'acme/widgets#42',
          state: 'open',
          startedBy: 'agent-tool',
          startedAt: '1970-01-01T00:00:01.000Z',
          lastReadAt: '1970-01-01T00:00:02.000Z',
        },
      ],
    })
  })

  it('says so when the Host refuses, and when no Host runs watches', async () => {
    const refused = makeIssueToolSetup()
    refused.watches.start.mockResolvedValue({
      status: 'refused',
      reason: 'not-watchable',
      message: 'OpenWaggle can watch issues on GitHub, GitLab and TanStack Source only.',
    })
    expect((await refused.callTool('issue_watch', { number: 42 })).details).toMatchObject({
      ok: false,
      code: 'unsupported',
    })

    const absent = makeIssueToolSetup({ issueWatches: 'absent' })
    expect((await absent.callTool('issue_watch', { number: 42 })).details).toMatchObject({
      ok: false,
      code: 'unsupported',
    })
    expect((await absent.callTool('issue_watch', { action: 'list' })).details).toMatchObject({
      watches: [],
    })
  })

  it('needs an issue to start or stop, and one way to name it', async () => {
    const { callTool, watches } = makeIssueToolSetup()

    expect((await callTool('issue_watch', {})).details).toMatchObject({
      ok: false,
      code: 'invalid-target',
    })
    expect(
      (await callTool('issue_watch', { url: SAMPLE_ISSUE.url, number: 42 })).details,
    ).toMatchObject({ ok: false, code: 'invalid-target' })
    expect((await callTool('issue_watch', { number: 42, until: 'closed' })).details).toMatchObject({
      ok: false,
      code: 'invalid-target',
    })
    expect(watches.start).not.toHaveBeenCalled()
  })
})
