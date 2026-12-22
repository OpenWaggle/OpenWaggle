import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { describe, expect, it } from 'vitest'
import { mergeVisibleSidebarSessions } from '../remote-sidebar-session-results'

/** A Queen whose last Worker Run ended at 3, with `runningWorkerCount` Workers running. */
function queen(runningWorkerCount: number) {
  return {
    id: SessionId('queen'),
    title: 'Queen',
    projectPath: '/repo',
    createdAt: 1,
    updatedAt: 3,
    lineage: {
      role: 'queen',
      directWorkerCount: 1,
      activeDirectWorkerCount: 0,
      workersLastRunEndedAt: 3,
      runningWorkerCount,
    },
  } satisfies SessionSummary
}

describe('mergeVisibleSidebarSessions (ADR 0065)', () => {
  it('shows the loaded catalog entry, which follows Worker Runs, over a search copy', () => {
    const searched = queen(2)
    const loaded = queen(0)
    const merged = mergeVisibleSidebarSessions({
      loadedSessions: [loaded],
      remoteSessions: [searched],
      normalizedQuery: 'zzz',
      projectDisplayNames: {},
    })
    expect(merged).toEqual([loaded])
  })
})
