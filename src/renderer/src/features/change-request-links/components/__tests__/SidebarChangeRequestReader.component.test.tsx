import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SidebarChangeRequestReader } from '../SidebarChangeRequestReader'

const { summaries, summaryRows } = vi.hoisted(() => ({
  summaries: vi.fn(),
  summaryRows: new Map<string, unknown>(),
}))

vi.mock('@/queries/linked-change-requests', () => ({
  useLinkedChangeRequestSummaries: (ids: readonly SessionId[] | null) => {
    summaries(ids)
    return { rows: summaryRows, truncated: false, loaded: true }
  },
}))

vi.mock('../../lib/sidebar-change-request-open', () => ({
  useSidebarChangeRequestHost: () => ({ openInApp: vi.fn(), showError: vi.fn() }),
}))

function listed(...ids: string[]) {
  return ids.map((id) => {
    const session: SessionSummary = {
      id: SessionId(id),
      title: id,
      projectPath: '/repo',
      createdAt: 1,
      updatedAt: 1,
    }
    return session
  })
}

describe('SidebarChangeRequestReader', () => {
  it('saves which Sessions it found linked, for the next launch’s first paint', () => {
    summaryRows.set('linked-session', {})

    render(<SidebarChangeRequestReader sessions={listed('linked-session', 'plain-session')} />)

    expect(localStorage.getItem('openwaggle:sidebar-linked-sessions:v1')).toBe('linked-session')
    summaryRows.clear()
  })

  it('passes the read one id array while the listed Sessions stay the same', () => {
    const { rerender } = render(<SidebarChangeRequestReader sessions={listed('b', 'a')} />)
    // The Sidebar builds a new Session list on every render.
    rerender(<SidebarChangeRequestReader sessions={listed('b', 'a')} />)
    rerender(<SidebarChangeRequestReader sessions={listed('a', 'b', 'c')} />)

    const [first, second, third] = summaries.mock.calls.map(([ids]) => ids)
    expect(first).toEqual(['b', 'a'])
    expect(second).toBe(first)
    expect(third).toEqual(['a', 'b', 'c'])
  })
})
