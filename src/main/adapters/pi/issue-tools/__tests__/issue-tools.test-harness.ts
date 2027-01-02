import type { ExtensionToolContext } from '@earendil-works/pi-coding-agent'
import type { AgentAuthorizationMode } from '@shared/types/agent-authorization'
import { type IssueDetail, NO_ISSUE_CAPABILITIES } from '@shared/types/issue-tracker'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fromPartial } from '@total-typescript/shoehorn'
import { vi } from 'vitest'
import type { IssueTrackerDriver } from '../../../../ports/issue-tracker-driver'
import {
  configureIssueTrackerDrivers,
  issueTrackerService,
} from '../../../../services/source-control/issue-tracker-service-runtime'
import { OPENWAGGLE_AUTHORIZE_KEY } from '../../agent-kernel/openwaggle-authorize-channel'
import type { AgentIssueWatches } from '../../../../services/source-control/found-issue-listener'
import type { IssueToolBackend } from '../issue-tool-authorize'
import { runIssueTool } from '../issue-tools-api'
import type { IssueToolName } from '../issue-tools-parameters'

export const SAMPLE_ISSUE: IssueDetail = {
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

interface AuthorizeRequest {
  readonly title: string
  readonly message: string
  readonly scopeKey?: { readonly resource?: string }
}

interface SetupOptions {
  readonly mode?: AgentAuthorizationMode
  readonly hasUI?: boolean
  readonly approved?: boolean | ((request: AuthorizeRequest) => boolean)
  readonly resolveRemoteRepository?: IssueToolBackend['resolveRemoteRepository']
  /** The Host's issue watches the tool reaches; none in a process that runs no Host. */
  readonly issueWatches?: 'absent'
}

function makeDriver() {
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
  return driver
}

export function makeIssueToolSetup(options: SetupOptions = {}) {
  const linkIssue = vi.fn(async () => ({
    status: 'linked' as const,
    link: fromPartial({ key: 'issue:github.com/acme/widgets#43' }),
  }))
  const unlinkIssue = vi.fn(async () => ({ status: 'unlinked' as const }))
  const watches = {
    start: vi.fn<AgentIssueWatches['start']>(async () => ({
      status: 'started' as const,
      link: fromPartial({ key: 'issue:github.com/acme/widgets#42' }),
      watch: { startedBy: 'agent-tool' as const, startedAt: 1_000, lastReadAt: null },
    })),
    stop: vi.fn<AgentIssueWatches['stop']>(async () => ({ status: 'stopped' as const })),
    list: vi.fn<AgentIssueWatches['list']>(async () => []),
  }
  const driver = makeDriver()
  configureIssueTrackerDrivers([driver])

  const authorize = vi.fn(async (request: AuthorizeRequest) =>
    typeof options.approved === 'function' ? options.approved(request) : (options.approved ?? true),
  )
  const ctx = fromPartial<ExtensionToolContext>({
    hasUI: options.hasUI ?? true,
    ui: Object.assign({ confirm: async () => false }, { [OPENWAGGLE_AUTHORIZE_KEY]: authorize }),
  })
  const backend = fromPartial<IssueToolBackend>({
    access: () => ({ read: async () => DEFAULT_SETTINGS, write: async () => undefined }),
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
    resolveRemoteRepository: options.resolveRemoteRepository ?? (async () => null),
    issueService: issueTrackerService,
    linkIssue,
    unlinkIssue,
    issueWatches: () => (options.issueWatches === 'absent' ? null : watches),
  })
  const callTool = (name: IssueToolName, params: unknown) =>
    runIssueTool({
      name,
      toolCallId: `call-${name}`,
      params,
      ctx,
      sessionId: 'session-1',
      workspace: async () => ({ workingPath: '/repo', projectPath: '/repo' }),
      backend,
      resolveAuthorizationMode: async () => options.mode ?? 'yolo',
    })
  return { driver, authorize, linkIssue, unlinkIssue, watches, callTool }
}
