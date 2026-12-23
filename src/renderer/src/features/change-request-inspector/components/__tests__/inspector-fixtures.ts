import type { ChangeRequestActivity } from '@shared/types/change-request-conversation'
import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import type { ChangeRequestChecks } from '@shared/types/change-request-hosted'
import type { VcsChangeRequestDetails } from '@shared/types/git'
import type { ChangeRequestSectionName } from '@shared/types/linked-change-request'
import { type Mock, vi } from 'vitest'

/*
 * Imports nothing that reaches the IPC module, so a `vi.mock` factory can load it.
 *
 * The window's API as the inspector uses it, for `vi.mock('@/shared/lib/ipc', ...)`, with the
 * panel snapshot, the two section reads and the linked-request read each settable per test.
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
  readonly listLinkedChangeRequests: HostCall
  readonly onSessionHostEvent: Subscription
  readonly onSessionHostResyncRequired: Subscription
} = {
  getChangeRequestPanel: vi.fn(),
  mergeChangeRequest: vi.fn(),
  openExternal: vi.fn(),
  refreshSourceControlStatus: vi.fn(),
  readChangeRequest: vi.fn(),
  listLinkedChangeRequests: vi.fn(),
  onSessionHostEvent: vi.fn(() => () => undefined),
  onSessionHostResyncRequired: vi.fn(() => () => undefined),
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

/** Answers `change-request:read` with these outcomes, a value with nothing in it by default. */
export function answerReads(
  reads: {
    readonly checks?: ChangeRequestOutcome<ChangeRequestChecks>
    readonly conversation?: ChangeRequestOutcome<ChangeRequestActivity>
  } = {},
) {
  inspectorApi.readChangeRequest.mockImplementation(
    (_target: unknown, section: ChangeRequestSectionName) =>
      Promise.resolve(
        section === 'checks'
          ? { section, outcome: reads.checks ?? { ok: true, value: NO_CHECKS } }
          : { section, outcome: reads.conversation ?? { ok: true, value: NO_ACTIVITY } },
      ),
  )
}

export function resetInspectorApi() {
  inspectorApi.getChangeRequestPanel.mockReset().mockResolvedValue(panelSnapshot())
  inspectorApi.mergeChangeRequest.mockReset()
  inspectorApi.openExternal.mockReset().mockResolvedValue(undefined)
  inspectorApi.refreshSourceControlStatus.mockReset().mockResolvedValue(undefined)
  inspectorApi.listLinkedChangeRequests.mockReset().mockResolvedValue([])
  inspectorApi.readChangeRequest.mockReset()
  answerReads()
}

/** The sections read so far, in order. */
export function sectionsRead() {
  return inspectorApi.readChangeRequest.mock.calls.map((call) => call[1])
}
