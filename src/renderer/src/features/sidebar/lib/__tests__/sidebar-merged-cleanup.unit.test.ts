import { SessionId } from '@shared/types/brand'
import type { LinkedChangeRequestGlyph } from '@shared/types/linked-change-request'
import type { SessionSummary } from '@shared/types/session'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import type { SessionChangeRequestRow } from '@/queries/linked-change-request-view'
import {
  eligibleMergedCleanupSessions,
  isSessionEligibleForMergedCleanup,
} from '../sidebar-merged-cleanup'
import { NO_QUEEN_WORKER_ATTENTION } from '../worker-attention'

function makeSession(overrides: Partial<SessionSummary> = {}) {
  return fromPartial<SessionSummary>({
    id: SessionId('s-1'),
    title: 'Merged PR work',
    projectPath: '/repo',
    createdAt: 1000,
    updatedAt: 2000,
    ...overrides,
  })
}

function makeChangeRequest(
  sessionId: SessionId,
  mainState: LinkedChangeRequestGlyph['state'],
  extraStates: readonly LinkedChangeRequestGlyph['state'][] = [],
) {
  const main = fromPartial<LinkedChangeRequestGlyph>({
    url: 'https://github.com/o/r/pull/1',
    number: 1,
    state: mainState,
  })
  const requests = [
    main,
    ...extraStates.map((state, index) =>
      fromPartial<LinkedChangeRequestGlyph>({
        url: `https://github.com/o/r/pull/${String(index + 2)}`,
        number: index + 2,
        state,
      }),
    ),
  ]
  const row: SessionChangeRequestRow = {
    sessionId,
    main,
    count: requests.length,
    workingWhileChecksRun: false,
    requests,
  }
  return row
}

describe('sidebar-merged-cleanup', () => {
  it('marks an idle, unpinned session with a merged change request eligible', () => {
    const session = makeSession()
    const eligible = isSessionEligibleForMergedCleanup({
      session,
      rowState: 'idle',
      changeRequestRow: makeChangeRequest(session.id, 'merged'),
      isPinned: false,
      workerAttention: NO_QUEEN_WORKER_ATTENTION,
      isActiveSession: false,
      forAutoArchive: true,
    })
    expect(eligible).toBe(true)
  })

  it.each([
    ['no change request', { changeRequestRow: undefined }],
    ['open change request', { changeRequestRow: makeChangeRequest(SessionId('s-1'), 'open') }],
    [
      'merged primary with open secondary request',
      { changeRequestRow: makeChangeRequest(SessionId('s-1'), 'merged', ['open']) },
    ],
    [
      'merged primary with draft secondary request',
      { changeRequestRow: makeChangeRequest(SessionId('s-1'), 'merged', ['draft']) },
    ],
    ['non-idle row state (working)', { rowState: 'working' as const }],
    ['unseen completed row state', { rowState: 'completed' as const }],
    ['pinned session', { isPinned: true }],
    ['Queen with Worker needing you', { workerAttention: { needYou: 1, waiting: 0 } }],
    [
      'Queen with running Worker',
      {
        session: makeSession({
          lineage: fromPartial({
            role: 'queen',
            activeDirectWorkerCount: 1,
            runningWorkerCount: 1,
          }),
        }),
      },
    ],
    ['currently open session during auto-archive', { isActiveSession: true, forAutoArchive: true }],
  ])('rejects %s', (_label, patch) => {
    const session = makeSession()
    const eligible = isSessionEligibleForMergedCleanup({
      session,
      rowState: 'idle',
      changeRequestRow: makeChangeRequest(session.id, 'merged'),
      isPinned: false,
      workerAttention: NO_QUEEN_WORKER_ATTENTION,
      isActiveSession: false,
      forAutoArchive: false,
      ...patch,
    })
    expect(eligible).toBe(false)
  })

  it('allows manual cleanup of the currently open idle merged session', () => {
    const session = makeSession()
    const result = eligibleMergedCleanupSessions({
      sessions: [session],
      stateOf: () => 'idle',
      changeRequestRows: new Map([[session.id, makeChangeRequest(session.id, 'merged')]]),
      pinnedSessionIds: new Set(),
      workerAttentionOf: () => NO_QUEEN_WORKER_ATTENTION,
      activeSessionId: String(session.id),
      forAutoArchive: false,
    })
    expect(result).toHaveLength(1)
  })

  it('excludes the active Worker’s Queen (activeHiveRootId) during auto-archive, while allowing manual cleanup', () => {
    const queen = makeSession({ id: SessionId('queen-1') })
    const rows = new Map([[queen.id, makeChangeRequest(queen.id, 'merged')]])

    const autoResult = eligibleMergedCleanupSessions({
      sessions: [queen],
      stateOf: () => 'idle',
      changeRequestRows: rows,
      pinnedSessionIds: new Set(),
      workerAttentionOf: () => NO_QUEEN_WORKER_ATTENTION,
      activeSessionId: 'worker-1',
      activeHiveRootId: String(queen.id),
      forAutoArchive: true,
    })
    expect(autoResult).toHaveLength(0)

    const manualResult = eligibleMergedCleanupSessions({
      sessions: [queen],
      stateOf: () => 'idle',
      changeRequestRows: rows,
      pinnedSessionIds: new Set(),
      workerAttentionOf: () => NO_QUEEN_WORKER_ATTENTION,
      activeSessionId: 'worker-1',
      activeHiveRootId: String(queen.id),
      forAutoArchive: false,
    })
    expect(manualResult).toHaveLength(1)
  })

  it('excludes popped-out sessions and popped-out Worker Queens during auto-archive', () => {
    const popped = makeSession({ id: SessionId('popped-1') })
    const queen = makeSession({ id: SessionId('queen-popped') })
    const rows = new Map([
      [popped.id, makeChangeRequest(popped.id, 'merged')],
      [queen.id, makeChangeRequest(queen.id, 'merged')],
    ])

    const autoResult = eligibleMergedCleanupSessions({
      sessions: [popped, queen],
      stateOf: () => 'idle',
      changeRequestRows: rows,
      pinnedSessionIds: new Set(),
      workerAttentionOf: () => NO_QUEEN_WORKER_ATTENTION,
      activeSessionId: null,
      poppedOutSessionId: String(popped.id),
      poppedOutHiveRootId: String(queen.id),
      forAutoArchive: true,
    })
    expect(autoResult).toHaveLength(0)

    const manualResult = eligibleMergedCleanupSessions({
      sessions: [popped, queen],
      stateOf: () => 'idle',
      changeRequestRows: rows,
      pinnedSessionIds: new Set(),
      workerAttentionOf: () => NO_QUEEN_WORKER_ATTENTION,
      activeSessionId: null,
      poppedOutSessionId: String(popped.id),
      poppedOutHiveRootId: String(queen.id),
      forAutoArchive: false,
    })
    expect(manualResult).toHaveLength(2)
  })

  it('fails closed for Queens with Workers when excludeQueensWithWorkers is true during auto-archive', () => {
    const queen = makeSession({
      id: SessionId('queen-fail-closed'),
      lineage: fromPartial({ role: 'queen', directWorkerCount: 2, activeDirectWorkerCount: 0 }),
    })
    const solo = makeSession({ id: SessionId('solo-1') })
    const rows = new Map([
      [queen.id, makeChangeRequest(queen.id, 'merged')],
      [solo.id, makeChangeRequest(solo.id, 'merged')],
    ])

    const result = eligibleMergedCleanupSessions({
      sessions: [queen, solo],
      stateOf: () => 'idle',
      changeRequestRows: rows,
      pinnedSessionIds: new Set(),
      workerAttentionOf: () => NO_QUEEN_WORKER_ATTENTION,
      activeSessionId: null,
      excludeQueensWithWorkers: true,
      forAutoArchive: true,
    })
    expect(result.map((item) => item.id)).toEqual([solo.id])
  })
})
