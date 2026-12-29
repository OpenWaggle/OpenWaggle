import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { SessionContextRowState } from '@/features/git/hooks/useSessionContextRow'
import { SessionContextRow } from '../SessionContextRow'

function makeStrip(overrides: Partial<SessionContextRowState> = {}) {
  return {
    visible: true,
    editable: true,
    workspaceKind: 'worktree',
    baseRef: 'main',
    worktreePath: null,
    startFromOrigin: true,
    customBranch: null,
    existingWorkspaceId: null,
    existingWorktreePath: null,
    reusableWorktrees: [],
    dirtyFileCount: 3,
    carryUncommittedChanges: false,
    branchNames: ['main'],
    branchStatus: 'ready',
    changeRequests: [],
    sendPlan: { kind: 'create-worktree', baseRef: 'main' },
    setWorkspaceKind: vi.fn(),
    setBaseRef: vi.fn(),
    setStartFromOrigin: vi.fn(),
    setCustomBranch: vi.fn(),
    selectExistingWorktree: vi.fn(),
    setCarryUncommittedChanges: vi.fn(),
    loadChangeRequests: vi.fn(async () => {}),
    checkoutChangeRequest: vi.fn(async () => true),
    recreateWorktree: vi.fn(async () => true),
    switchToLocalMode: vi.fn(),
    ...overrides,
  } satisfies SessionContextRowState
}

describe('SessionContextRow Carry uncommitted changes footer', () => {
  it('renders the Carry N uncommitted changes toggle in New worktree mode when checkout is dirty', () => {
    const setCarryUncommittedChanges = vi.fn()
    render(<SessionContextRow strip={makeStrip({ setCarryUncommittedChanges })} />)

    fireEvent.click(screen.getByRole('button', { name: 'Workspace kind: New worktree' }))
    expect(screen.getByText('Carry 3 uncommitted changes')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('switch', { name: 'Carry uncommitted changes' }))
    expect(setCarryUncommittedChanges).toHaveBeenCalledWith(true)
  })

  it('shows the HEAD note when carrying changes and hides the footer when clean or in local mode', () => {
    const { rerender } = render(
      <SessionContextRow strip={makeStrip({ dirtyFileCount: 1, carryUncommittedChanges: true })} />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Workspace kind: New worktree' }))
    expect(screen.getByText('Carry 1 uncommitted change')).toBeInTheDocument()
    expect(screen.getByText('Starts from current checkout HEAD.')).toBeInTheDocument()

    rerender(<SessionContextRow strip={makeStrip({ dirtyFileCount: 0 })} />)
    expect(screen.queryByRole('switch', { name: 'Carry uncommitted changes' })).toBeNull()

    rerender(<SessionContextRow strip={makeStrip({ workspaceKind: 'local', dirtyFileCount: 4 })} />)
    expect(screen.queryByRole('switch', { name: 'Carry uncommitted changes' })).toBeNull()
  })
})
