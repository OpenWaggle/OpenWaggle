import type { ChangeRequestActivity } from '@shared/types/change-request-conversation'
import {
  type ChangeRequestCapabilities,
  type ChangeRequestOutcome,
  NO_CHANGE_REQUEST_CAPABILITIES,
} from '@shared/types/change-request-driver'
import type {
  ChangeRequestCheckLog,
  ChangeRequestChecks,
} from '@shared/types/change-request-hosted'
import type {
  ChangeRequestImage,
  ChangeRequestPageDetail,
  ChangeRequestSectionRequest,
} from '@shared/types/change-request-page'
import type { VcsChangeRequestDetails } from '@shared/types/git'
import { type Mock, vi } from 'vitest'

/*
 * Imports nothing that reaches the IPC module, so a `vi.mock` factory can load it.
 *
 * The window's API as the inspector uses it, for `vi.mock('@/shared/lib/ipc', ...)`, with the
 * panel snapshot, the section reads, the writes and the linked-request read each settable per test.
 */
/** A Host call: whatever its arguments, it answers later. */
type HostCall = Mock<(...args: never[]) => Promise<unknown>>
type Subscription = Mock<(...args: never[]) => () => void>

export const inspectorApi: {
  readonly getChangeRequestPanel: HostCall
  readonly mergeChangeRequest: HostCall
  readonly openExternal: HostCall
  readonly refreshSourceControlStatus: HostCall
  readonly readChangeRequest: HostCall
  readonly writeChangeRequest: HostCall
  readonly listLinkedChangeRequests: HostCall
  readonly onSessionHostEvent: Subscription
  readonly onSessionHostResyncRequired: Subscription
  readonly onWorktreeLaunch: Subscription
} = {
  getChangeRequestPanel: vi.fn(),
  mergeChangeRequest: vi.fn(),
  openExternal: vi.fn(),
  refreshSourceControlStatus: vi.fn(),
  readChangeRequest: vi.fn(),
  writeChangeRequest: vi.fn(),
  listLinkedChangeRequests: vi.fn(),
  onSessionHostEvent: vi.fn(() => () => undefined),
  onSessionHostResyncRequired: vi.fn(() => () => undefined),
  onWorktreeLaunch: vi.fn(() => () => undefined),
}

export const REQUEST_URL = 'https://github.com/o/r/pull/7'

export function requestDetails(overrides: Partial<VcsChangeRequestDetails> = {}) {
  return {
    title: 'Ship lifecycle panel',
    url: REQUEST_URL,
    baseRef: 'main',
    headRef: 'feature/panel',
    state: 'open',
    reference: '7',
    headCommit: 'abcdef1234567890',
    author: 'octocat',
    changedFiles: 1,
    additions: 4,
    deletions: 1,
    files: [{ path: 'src/panel.tsx', additions: 4, deletions: 1 }],
    checks: [{ name: 'Unit', status: 'passed', url: null }],
    reviewDecision: 'approved',
    mergeability: 'mergeable',
    commentsCount: 2,
    reviewsCount: 1,
    reviewThreadsCount: null,
    unresolvedReviewThreadsCount: null,
    merge: { allowed: true, reason: null, methods: ['merge', 'squash'] },
    ...overrides,
  } satisfies VcsChangeRequestDetails
}

export function panelSnapshot(selected = requestDetails(), others: VcsChangeRequestDetails[] = []) {
  return {
    ok: true,
    snapshot: {
      provider: { id: 'github', host: 'github.com' },
      currentRef: 'feature/panel',
      account: null,
      selected,
      changeRequests: [selected, ...others],
    },
  }
}

const NO_CHECKS: ChangeRequestChecks = { headCommit: 'abcdef1234567890', state: 'none', checks: [] }
const NO_ACTIVITY: ChangeRequestActivity = {
  conversation: [],
  reviewThreads: [],
  timeline: [],
  truncated: false,
}

/** The request as the Pull requests page reads it, with these capabilities and this description. */
export function pageDetail(
  capabilities: Partial<ChangeRequestCapabilities>,
  body: string | null = null,
) {
  const details = requestDetails()
  const outcome: ChangeRequestOutcome<ChangeRequestPageDetail> = {
    ok: true,
    value: {
      detail: {
        ...details,
        repository: { provider: 'github', host: 'github.com', owner: 'o', repository: 'r' },
        number: 7,
        checksState: 'passing',
        updatedAt: '2026-12-22T09:00:00Z',
        labels: [],
        body,
      },
      permissions: null,
      capabilities: { ...NO_CHANGE_REQUEST_CAPABILITIES, ...capabilities },
      projectPath: null,
    },
  }
  return outcome
}

const UNSUPPORTED = { ok: false, code: 'unsupported', message: 'Not in this fixture.' } as const

interface SectionReads {
  readonly checks?: ChangeRequestOutcome<ChangeRequestChecks>
  readonly conversation?: ChangeRequestOutcome<ChangeRequestActivity>
  /** The request's detail; unsupported by default, so no write and no description shows. */
  readonly detail?: ChangeRequestOutcome<ChangeRequestPageDetail>
  readonly image?: ChangeRequestOutcome<ChangeRequestImage>
  readonly checkLog?: ChangeRequestOutcome<ChangeRequestCheckLog>
}

function sectionOutcome(reads: SectionReads, section: string) {
  if (section === 'checks') return reads.checks ?? { ok: true, value: NO_CHECKS }
  if (section === 'conversation') return reads.conversation ?? { ok: true, value: NO_ACTIVITY }
  if (section === 'detail') return reads.detail ?? UNSUPPORTED
  if (section === 'image') return reads.image ?? UNSUPPORTED
  if (section === 'check-log') return reads.checkLog ?? UNSUPPORTED
  return UNSUPPORTED
}

/** Answers `change-request:read` with these outcomes, a value with nothing in it by default. */
export function answerReads(reads: SectionReads = {}) {
  inspectorApi.readChangeRequest.mockImplementation(
    (_target: unknown, request: ChangeRequestSectionRequest) => {
      const section = typeof request === 'string' ? request : request.section
      return Promise.resolve({ section, outcome: sectionOutcome(reads, section) })
    },
  )
}

export function resetInspectorApi() {
  inspectorApi.getChangeRequestPanel.mockReset().mockResolvedValue(panelSnapshot())
  inspectorApi.mergeChangeRequest.mockReset()
  inspectorApi.openExternal.mockReset().mockResolvedValue(undefined)
  inspectorApi.refreshSourceControlStatus.mockReset().mockResolvedValue(undefined)
  inspectorApi.listLinkedChangeRequests.mockReset().mockResolvedValue([])
  inspectorApi.readChangeRequest.mockReset()
  inspectorApi.writeChangeRequest.mockReset().mockResolvedValue({ status: 'done', detail: null })
  answerReads()
}

/** The sections read so far, in order. */
export function sectionsRead() {
  return inspectorApi.readChangeRequest.mock.calls.map((call) => {
    const request: unknown = call[1]
    return typeof request === 'object' && request !== null && 'section' in request
      ? request.section
      : request
  })
}
