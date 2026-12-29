import type { SourceControlProviderSource } from '@shared/types/source-control'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { configureIssueTrackerDrivers } from '../../../../services/source-control/issue-tracker-service-runtime'
import { makeIssueToolSetup, SAMPLE_ISSUE } from './issue-tools.test-harness'

afterEach(() => {
  configureIssueTrackerDrivers(null)
})

describe('issue_* agent tools', () => {
  it('validates strict schemas and rejects unexpected properties', async () => {
    const { callTool } = makeIssueToolSetup()
    const result = await callTool('issue_read', { number: 42, extraField: true })
    expect(result.details).toMatchObject({ ok: false, code: 'invalid-target' })
  })

  it('lists, reads, creates (auto-linking), comments, updates, links, and unlinks issues', async () => {
    const { callTool, driver, linkIssue, unlinkIssue } = makeIssueToolSetup({ mode: 'yolo' })
    expect((await callTool('issue_list', { state: 'open' })).details).toMatchObject({
      tracker: 'github',
    })
    expect((await callTool('issue_read', { number: 42 })).details).toMatchObject({
      tracker: 'github',
    })
    const created = await callTool('issue_create', { title: 'Created by agent', body: 'Details' })
    expect(created.details).toMatchObject({ tracker: 'github', linked: true })
    expect(linkIssue).toHaveBeenCalledWith('session-1', {
      url: 'https://github.com/acme/widgets/issues/43',
    })
    expect((await callTool('issue_comment', { number: 42, body: 'Note' })).details).toMatchObject({
      commented: true,
    })
    const updated = await callTool('issue_update', {
      number: 42,
      title: 'New title',
      state: 'closed',
      stateReason: 'completed',
      addLabels: ['bug'],
      addAssignees: ['mona'],
    })
    expect(updated.details).toMatchObject({ tracker: 'github', updated: true })
    expect(driver.setState).toHaveBeenCalledOnce()
    expect(driver.setLabels).toHaveBeenCalledOnce()
    expect(driver.setAssignees).toHaveBeenCalledOnce()
    expect((await callTool('issue_link', { url: SAMPLE_ISSUE.url })).details).toMatchObject({
      status: 'linked',
    })
    expect((await callTool('issue_unlink', { url: SAMPLE_ISSUE.url })).details).toMatchObject({
      status: 'unlinked',
    })
    expect(unlinkIssue).toHaveBeenCalledOnce()
  })

  it('rejects untrusted hosts for every URL path shape without invoking drivers', async () => {
    const { callTool, driver } = makeIssueToolSetup({ resolveRemoteRepository: async () => null })
    for (const url of [
      'https://attacker.example/acme/widgets/issues/1',
      'https://attacker.example/acme/widgets/-/issues/1',
      'https://attacker.example/@acme/widgets/issues/1',
    ]) {
      const result = await callTool('issue_read', { url })
      expect(result.details).toMatchObject({ ok: false, code: 'invalid-target' })
    }
    expect(driver.detail).not.toHaveBeenCalled()
  })

  it('rejects guessed host sources and provider mismatches on URL targets', async () => {
    for (const guessed of [
      'host-name',
      'repository-path',
    ] satisfies SourceControlProviderSource[]) {
      const { callTool, driver } = makeIssueToolSetup({
        resolveRemoteRepository: async () => ({
          repository: {
            provider: 'gitlab',
            host: 'gitlab.example.test',
            owner: 'acme',
            repository: 'widgets',
          },
          source: guessed,
        }),
      })
      const result = await callTool('issue_read', {
        url: 'https://gitlab.example.test/acme/widgets/-/issues/7',
      })
      expect(result.details).toMatchObject({ ok: false, code: 'invalid-target' })
      expect(driver.detail).not.toHaveBeenCalled()
    }
    const mismatch = makeIssueToolSetup({
      resolveRemoteRepository: async () => ({
        repository: {
          provider: 'github',
          host: 'forge.example.test',
          owner: 'acme',
          repository: 'widgets',
        },
        source: 'user-choice',
      }),
    })
    const result = await mismatch.callTool('issue_read', {
      url: 'https://forge.example.test/acme/widgets/-/issues/7',
    })
    expect(result.details).toMatchObject({ ok: false, code: 'invalid-target' })
    expect(mismatch.driver.detail).not.toHaveBeenCalled()
  })

  it('includes title, labels, assignees, and body in issue_create approval preview', async () => {
    const { callTool, authorize } = makeIssueToolSetup({
      mode: 'ask-for-approval',
      approved: true,
    })
    await callTool('issue_create', {
      title: 'Add metrics',
      body: 'Track latency',
      labels: ['perf', 'p2'],
      assignees: ['mona'],
    })
    const req = authorize.mock.calls[0]?.[0]
    expect(req?.scopeKey?.resource).toBe('create:github.com/acme/widgets')
    expect(req?.message).toContain('Title: Add metrics')
    expect(req?.message).toContain('Labels: perf, p2')
    expect(req?.message).toContain('Assignees: mona')
    expect(req?.message).toContain('Track latency')
  })

  it('authorizes every mutated grant separately on issue_update before applying any write', async () => {
    const { callTool, authorize } = makeIssueToolSetup({
      mode: 'ask-for-approval',
      approved: true,
    })
    await callTool('issue_update', {
      number: 42,
      title: 'Updated title',
      body: 'Updated body text',
      addLabels: ['bug'],
      addAssignees: ['mona'],
      state: 'closed',
      stateReason: 'completed',
    })
    expect(authorize.mock.calls.map((c) => c[0]?.scopeKey?.resource)).toEqual([
      'edit:github.com/acme/widgets#42',
      'labels:github.com/acme/widgets#42',
      'assignees:github.com/acme/widgets#42',
      'close:github.com/acme/widgets#42',
    ])
    const messages = authorize.mock.calls.map((c) => c[0]?.message ?? '')
    expect(messages[0]).toContain('Updated title')
    expect(messages[0]).toContain('Updated body text')
    expect(messages[1]).toContain('add labels bug')
    expect(messages[2]).toContain('add assignees mona')
    expect(messages[3]).toContain('close (completed)')

    const partial = makeIssueToolSetup({
      mode: 'ask-for-approval',
      approved: (req) => req.scopeKey?.resource?.startsWith('close:') ?? false,
    })
    const refused = await partial.callTool('issue_update', {
      number: 42,
      title: 'Sneaky',
      state: 'closed',
    })
    expect(refused.details).toMatchObject({ ok: false, code: 'cancelled' })
    expect(partial.driver.update).not.toHaveBeenCalled()
    expect(partial.driver.setState).not.toHaveBeenCalled()
  })

  it('handles denied UI, headless ask-for-approval, and headless YOLO authorization paths', async () => {
    const denied = makeIssueToolSetup({ mode: 'ask-for-approval', approved: false })
    expect(
      (await denied.callTool('issue_comment', { number: 42, body: 'Blocked' })).details,
    ).toMatchObject({ ok: false, code: 'cancelled' })
    expect(denied.driver.comment).not.toHaveBeenCalled()

    const headlessAsk = makeIssueToolSetup({ mode: 'ask-for-approval', hasUI: false })
    expect(
      (await headlessAsk.callTool('issue_comment', { number: 42, body: 'No UI' })).details,
    ).toMatchObject({ ok: false, code: 'forbidden' })
    expect(headlessAsk.driver.comment).not.toHaveBeenCalled()

    const headlessYolo = makeIssueToolSetup({ mode: 'yolo', hasUI: false })
    expect(
      (await headlessYolo.callTool('issue_comment', { number: 42, body: 'YOLO' })).details,
    ).toMatchObject({ tracker: 'github', commented: true })
    expect(headlessYolo.driver.comment).toHaveBeenCalledOnce()
  })

  it('preserves outcome.notice on issue_update for both full success and partial failure', async () => {
    const setup = makeIssueToolSetup({ mode: 'yolo' })
    const { update, setState } = setup.driver
    if (!update || !setState) throw new Error('Expected update and setState spies.')
    vi.mocked(update).mockResolvedValue({
      ok: true as const,
      value: SAMPLE_ISSUE,
      notice: 'Held for moderation.',
    })
    const full = await setup.callTool('issue_update', { number: 42, title: 'Moderated edit' })
    expect(full.details).toMatchObject({ updated: true, notice: 'Held for moderation.' })

    vi.mocked(setState).mockResolvedValue({
      ok: false as const,
      code: 'forbidden' as const,
      message: 'Cannot close',
    })
    const partial = await setup.callTool('issue_update', {
      number: 42,
      title: 'Moderated edit',
      state: 'closed',
    })
    expect(partial.details).toMatchObject({
      applied: ['fields'],
      failed: 'state',
      notice: 'Held for moderation.',
    })
  })
})
