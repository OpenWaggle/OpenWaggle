import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { SessionContextRowState } from '@/features/git/hooks/useSessionContextRow'
import { SessionContextRow } from '../SessionContextRow'

function stripState(overrides: Partial<SessionContextRowState> = {}) {
  const state: SessionContextRowState = {
    visible: true,
    editable: true,
    workspaceKind: 'worktree',
    baseRef: 'main',
    worktreePath: null,
    startFromOrigin: false,
    branchNames: ['main', 'develop'],
    branchStatus: 'ready',
    changeRequests: [],
    sendPlan: { kind: 'create-worktree', baseRef: 'main' },
    setWorkspaceKind: vi.fn(),
    setBaseRef: vi.fn(),
    setStartFromOrigin: vi.fn(),
    loadChangeRequests: vi.fn(async () => {}),
    checkoutChangeRequest: vi.fn(async () => true),
    recreateWorktree: vi.fn(async () => true),
    switchToLocalMode: vi.fn(),
    ...overrides,
  }
  return state
}

describe('SessionContextRow', () => {
  it('renders nothing when not visible', () => {
    const { container } = render(<SessionContextRow strip={stripState({ visible: false })} />)
    expect(container).toBeEmptyDOMElement()
  })

  // Regression guard for the selector consolidation: this half of the row owns the
  // Workspace kind ONLY. The ref is owned by the single run-target picker, so no
  // branch string and no second "Options" popover may appear here.
  it('shows the Workspace kind and nothing that names a ref', () => {
    render(<SessionContextRow strip={stripState({ baseRef: 'develop' })} />)

    expect(screen.getByRole('button', { name: 'Workspace kind: New worktree' })).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /options/i })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Worktree base branch')).not.toBeInTheDocument()
    expect(screen.queryByText('Start from origin')).not.toBeInTheDocument()
    expect(screen.queryByText('develop')).not.toBeInTheDocument()
  })

  it('shows the resolved Workspace kind without an editable control after first send', () => {
    render(<SessionContextRow strip={stripState({ editable: false })} />)

    expect(screen.getByTitle('Workspace kind: New worktree')).toHaveTextContent('Local worktree')
    expect(screen.queryByRole('button', { name: /Workspace kind/ })).not.toBeInTheDocument()
  })

  it('changes Workspace kind from an OpenWaggle menu instead of a native select', () => {
    const setWorkspaceKind = vi.fn()
    render(<SessionContextRow strip={stripState({ setWorkspaceKind })} />)

    fireEvent.click(screen.getByRole('button', { name: 'Workspace kind: New worktree' }))
    expect(screen.getByRole('menu')).toHaveClass('mb-3')
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Current checkout/ }))

    expect(setWorkspaceKind).toHaveBeenCalledWith('local')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('surfaces the send-block reason', () => {
    render(
      <SessionContextRow
        strip={stripState({ baseRef: null, sendPlan: { kind: 'blocked', reason: 'Pick a base' } })}
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('Pick a base')
  })

  /**
   * Criterion 6: a vanished worktree stops the send and offers both ways out. Without
   * this the agent silently receives a fresh empty tree and the session's earlier work
   * is gone with no UI signal.
   */
  it('offers recreate and use-checkout when the worktree has vanished', () => {
    const recreateWorktree = vi.fn(async () => true)
    const switchToLocalMode = vi.fn()
    render(
      <SessionContextRow
        strip={stripState({
          recreateWorktree,
          switchToLocalMode,
          sendPlan: { kind: 'worktree-missing', reason: 'Worktree is gone.' },
        })}
      />,
    )

    expect(screen.getByRole('alert')).toHaveTextContent('Worktree is gone.')
    // QA round 20 (D20-1): `text-status-error` is no colour of the theme, so the reason was grey.
    expect(screen.getByText('Worktree is gone.')).toHaveClass('text-error-text')

    fireEvent.click(screen.getByRole('button', { name: 'Recreate worktree' }))
    expect(recreateWorktree).toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Use current checkout' }))
    expect(switchToLocalMode).toHaveBeenCalled()
  })

  it('lists Previous worktree and additional Existing worktrees when reusable worktrees exist', () => {
    const selectExistingWorktree = vi.fn()
    const previous = {
      workspaceId: 'ws-prev',
      path: '/wt/repo/fix-dark-mode-aaaa1111',
      branch: 'ow/fix-dark-mode',
      lastUsedAt: 200,
    }
    const older = {
      workspaceId: 'ws-older',
      path: '/wt/repo/add-tests-bbbb2222',
      branch: 'ow/add-tests',
      lastUsedAt: 100,
    }
    render(
      <SessionContextRow
        strip={stripState({
          reusableWorktrees: [previous, older],
          selectExistingWorktree,
        })}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Workspace kind: New worktree' }))
    expect(screen.getByText('Existing worktrees')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Previous worktree/ }))

    expect(selectExistingWorktree).toHaveBeenCalledWith(previous)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })
})
