import type { ExtensionToolContext } from '@earendil-works/pi-coding-agent'
import type { AgentAuthorizationMode } from '@shared/types/agent-authorization'
import { type IssueDetail, NO_ISSUE_CAPABILITIES } from '@shared/types/issue-tracker'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IssueTrackerDriver } from '../../../../ports/issue-tracker-driver'
import {
  configureIssueTrackerDrivers,
  issueTrackerService,
} from '../../../../services/source-control/issue-tracker-service-runtime'
import { OPENWAGGLE_AUTHORIZE_KEY } from '../../agent-kernel/openwaggle-authorize-channel'
import type { IssueToolBackend } from '../issue-tool-authorize'
import { runIssueTool } from '../issue-tools-api'
import type { IssueToolName } from '../issue-tools-parameters'

const SAMPLE_ISSUE: IssueDetail = {
  tracker: 'github',
  host: 'github.com',
  repository: 'acme/widgets',
  number: 42,
  url: 'https://github.com/acme/widgets/issues/42',
  title: 'Fix issue list',
  state: 'open',
  stateReason: null,
  author: { login: 'mona', name: 'Mona', avatarUrl: null },
  assignees: [],
  labels: [],
  commentCount: 0,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-02T00:00:00Z',
  closedAt: null,
  body: 'Details',
  reactions: [],
  locked: false,
}

afterEach(() => {
  configureIssueTrackerDrivers(null)
})

function makeSetup(
  options: {
    readonly mode?: AgentAuthorizationMode
    readonly approved?: boolean
  } = {},
) {
  const linkIssue = vi.fn(async () => ({
    status: 'linked' as const,
    link: fromPartial({ key: 'github:github.com/acme/widgets#43' }),
  }))
  const unlinkIssue = vi.fn(async () => ({ status: 'unlinked' as const }))
  const driver: IssueTrackerDriver = {
    id: 'github',
    capabilities: {
      ...NO_ISSUE_CAPABILITIES,
      listStates: ['open', 'closed', 'all'],
      hostWideList: true,
      comments: true,
      create: true,
      edit: true,
      editState: true,
      labels: true,
      assignees: true,
    },
    list: vi.fn(async () => ({
      ok: true as const,
      value: { items: [SAMPLE_ISSUE], nextCursor: null },
    })),
    detail: vi.fn(async () => ({ ok: true as const, value: SAMPLE_ISSUE })),
    comments: vi.fn(async () => ({
      ok: true as const,
      value: { items: [], nextCursor: null, totalCount: 0 },
    })),
    create: vi.fn(async (_t, input) => ({
      ok: true as const,
      value: {
        ...SAMPLE_ISSUE,
        number: 43,
        title: input.title,
        url: 'https://github.com/acme/widgets/issues/43',
      },
    })),
    comment: vi.fn(async () => ({ ok: true as const, value: null })),
    update: vi.fn(async () => ({ ok: true as const, value: SAMPLE_ISSUE })),
    setState: vi.fn(async () => ({
      ok: true as const,
      value: { ...SAMPLE_ISSUE, state: 'closed' as const },
    })),
    setLabels: vi.fn(async () => ({ ok: true as const, value: null })),
    labelCandidates: vi.fn(async () => ({ ok: true as const, value: { items: [] } })),
    setAssignees: vi.fn(async () => ({ ok: true as const, value: null })),
    assigneeCandidates: vi.fn(async () => ({ ok: true as const, value: { items: [] } })),
  }
  configureIssueTrackerDrivers([driver])

  const authorize = vi.fn(async () => options.approved ?? true)
  const ctx = fromPartial<ExtensionToolContext>({
    hasUI: true,
    ui: Object.assign({ confirm: async () => false }, { [OPENWAGGLE_AUTHORIZE_KEY]: authorize }),
  })
  const backend = fromPartial<IssueToolBackend>({
    access: () => ({
      read: async () => DEFAULT_SETTINGS,
      write: async () => undefined,
    }),
    openWorkingTree: async () => ({
      sourceControl: {
        repository: {
          provider: 'github',
          host: 'github.com',
          owner: 'acme',
          repository: 'widgets',
        },
        source: 'user-choice',
        remoteName: 'origin',
        remoteUrl: 'https://github.com/acme/widgets.git',
        provider: fromPartial({ id: 'github' }),
        providerSource: 'user-choice',
        projectRoot: '/repo',
      },
      resolution: fromPartial({ kind: 'resolved' }),
    }),
    resolveProjectRoot: async () => '/repo',
    resolveRemoteRepository: async () => null,
    issueService: issueTrackerService,
    linkIssue,
    unlinkIssue,
  })

  async function callTool(name: IssueToolName, params: unknown) {
    return runIssueTool({
      name,
      toolCallId: `call-${name}`,
      params,
      ctx,
      sessionId: 'session-1',
      workspace: async () => ({ workingPath: '/repo', projectPath: '/repo' }),
      backend,
      resolveAuthorizationMode: async () => options.mode ?? 'yolo',
    })
  }

  return { driver, authorize, linkIssue, unlinkIssue, callTool }
}

describe('issue_* agent tools', () => {
  it('validates strict schemas and rejects unexpected properties', async () => {
    const { callTool } = makeSetup()
    const result = await callTool('issue_read', { number: 42, extraField: true })
    expect(result.details).toMatchObject({ ok: false, code: 'invalid-target' })
  })

  it('lists, reads, creates (auto-linking), comments, updates, links, and unlinks issues', async () => {
    const { callTool, driver, linkIssue, unlinkIssue } = makeSetup({ mode: 'yolo' })

    const listed = await callTool('issue_list', { state: 'open' })
    expect(listed.details).toMatchObject({ tracker: 'github', host: 'github.com' })

    const read = await callTool('issue_read', { number: 42 })
    expect(read.details).toMatchObject({ tracker: 'github' })

    const created = await callTool('issue_create', { title: 'Created by agent', body: 'Details' })
    expect(created.details).toMatchObject({ tracker: 'github', linked: true })
    expect(linkIssue).toHaveBeenCalledWith('session-1', {
      url: 'https://github.com/acme/widgets/issues/43',
    })

    const commented = await callTool('issue_comment', { number: 42, body: 'Update note' })
    expect(commented.details).toMatchObject({ tracker: 'github', commented: true })
    expect(driver.comment).toHaveBeenCalledOnce()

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

    const linked = await callTool('issue_link', {
      url: 'https://github.com/acme/widgets/issues/42',
    })
    expect(linked.details).toMatchObject({ status: 'linked' })
    const unlinked = await callTool('issue_unlink', {
      url: 'https://github.com/acme/widgets/issues/42',
    })
    expect(unlinked.details).toMatchObject({ status: 'unlinked' })
    expect(unlinkIssue).toHaveBeenCalledOnce()
  })

  it('blocks writes when authorization is refused in ask-for-approval mode', async () => {
    const { callTool, driver, authorize } = makeSetup({
      mode: 'ask-for-approval',
      approved: false,
    })
    const result = await callTool('issue_comment', { number: 42, body: 'Should be blocked' })
    expect(authorize).toHaveBeenCalledOnce()
    expect(driver.comment).not.toHaveBeenCalled()
    expect(result.details).toMatchObject({ ok: false, code: 'cancelled' })
  })
})
