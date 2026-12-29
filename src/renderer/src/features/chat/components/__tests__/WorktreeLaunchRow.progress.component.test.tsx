import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useTerminalStore } from '@/features/terminal'
import { WorktreeLaunchRow } from '../WorktreeLaunchRow'

const clearActionOutputSpy = vi.hoisted(() => vi.fn())

vi.mock('@/features/terminal', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/terminal')>()
  return {
    ...actual,
    clearActiveActionOutputView: (ownerKey: string) => {
      clearActionOutputSpy(ownerKey)
      actual.clearActiveActionOutputView(ownerKey)
    },
  }
})

vi.mock('../../lib/worktree-launch-recovery', () => ({
  cancelFirstSend: vi.fn(async () => undefined),
  retryFirstSend: vi.fn(async () => undefined),
}))

describe('WorktreeLaunchRow Variant A timeline details', () => {
  beforeEach(() => {
    useTerminalStore.setState({ groups: {} })
    clearActionOutputSpy.mockClear()
  })

  it('shows live checkout percentage progress bar, step durations, setup output tail, and Open terminal', () => {
    const worktreePath = '/Users/diego/.openwaggle/worktrees/OpenWaggle/fix-nav-a1b2c3d4'
    render(
      <WorktreeLaunchRow
        sessionId="session-a"
        launch={{
          status: 'running',
          stage: 'running-setup',
          environment: 'worktree',
          startedAt: 1_000,
          updatedAt: 3_500,
          progressPercentage: 42,
          worktreePath,
          branch: 'ow/fix-nav',
          baseRef: 'origin/main',
          setupOutputTail: ['bun install --frozen-lockfile', 'Installed 120 packages in 1.1s'],
          details: ['Created ow/fix-nav from origin/main'],
          steps: [
            {
              stage: 'fetching-base',
              label: 'Pulling latest origin/main',
              startedAt: 1_000,
              completedAt: 1_800,
            },
            {
              stage: 'checking-out-files',
              label: 'Creating worktree ow/fix-nav from origin/main',
              startedAt: 1_800,
            },
          ],
        }}
      />,
    )

    expect(screen.getByRole('progressbar', { name: 'Checkout progress' })).toHaveAttribute(
      'aria-valuenow',
      '42',
    )
    expect(screen.getByText('42%')).toBeInTheDocument()
    expect(screen.getByText('0.8s')).toBeInTheDocument()
    expect(screen.getByLabelText('Setup output')).toHaveTextContent(
      'Installed 120 packages in 1.1s',
    )

    fireEvent.click(screen.getByRole('button', { name: /Open terminal/ }))
    const terminalGroup = useTerminalStore.getState().groups['session-a']
    expect(terminalGroup?.panelOpen).toBe(true)
    expect(terminalGroup?.tabs).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: 'More details' }))
    expect(screen.getByText('origin/main')).toBeInTheDocument()
    expect(screen.getByText('ow/fix-nav')).toBeInTheDocument()
    expect(screen.getByText('fix-nav-a1b2c3d4')).toBeInTheDocument()
    expect(screen.queryByText(/\.openwaggle\/worktrees/)).toBeNull()
  })

  it('shows branch badge and elapsed duration on the collapsed Worktree created trace', () => {
    render(
      <WorktreeLaunchRow
        sessionId="session-a"
        launch={{
          status: 'complete',
          stage: 'starting-task',
          startedAt: 1_000,
          updatedAt: 2_800,
          durationMs: 1_800,
          branch: 'ow/fix-nav',
          baseRef: 'origin/main',
          details: ['Created ow/fix-nav from origin/main'],
        }}
      />,
    )

    const trace = screen.getByRole('button', { name: /Worktree created/ })
    expect(trace).toHaveTextContent('ow/fix-nav')
    expect(trace).toHaveTextContent('1.8s')
  })

  it('hides Open terminal while checking out files or after checkout failure before folder exists', () => {
    const { rerender } = render(
      <WorktreeLaunchRow
        sessionId="session-a"
        launch={{
          status: 'running',
          stage: 'checking-out-files',
          environment: 'worktree',
          startedAt: 1_000,
          updatedAt: 2_000,
          worktreePath: '/Users/diego/.openwaggle/worktrees/OpenWaggle/fix-nav-a1b2c3d4',
          branch: 'ow/fix-nav',
          baseRef: 'origin/main',
          details: [],
        }}
      />,
    )

    expect(screen.queryByRole('button', { name: /Open terminal/ })).toBeNull()

    rerender(
      <WorktreeLaunchRow
        sessionId="session-a"
        launch={{
          status: 'failed',
          stage: 'checking-out-files',
          environment: 'worktree',
          startedAt: 1_000,
          updatedAt: 2_000,
          worktreePath: '/Users/diego/.openwaggle/worktrees/OpenWaggle/fix-nav-a1b2c3d4',
          branch: 'ow/fix-nav',
          baseRef: 'origin/main',
          errorMessage: 'Checkout failed',
          details: [],
        }}
      />,
    )

    expect(screen.queryByRole('button', { name: /Open terminal/ })).toBeNull()
  })

  it('opens a fresh worktree terminal even when a pre-send checkout tab exists, and reuses an existing worktree tab', () => {
    const worktreePath = '/Users/diego/.openwaggle/worktrees/OpenWaggle/fix-nav-a1b2c3d4'
    useTerminalStore.getState().createTerminal('session-a', '/Users/diego/Projects/OpenWaggle')
    render(
      <WorktreeLaunchRow
        sessionId="session-a"
        launch={{
          status: 'running',
          stage: 'running-setup',
          environment: 'worktree',
          startedAt: 1_000,
          updatedAt: 2_000,
          worktreePath,
          branch: 'ow/fix-nav',
          baseRef: 'origin/main',
          details: [],
        }}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /Open terminal/ }))
    const afterFirstClick = useTerminalStore.getState().groups['session-a']
    expect(afterFirstClick?.panelOpen).toBe(true)
    expect(afterFirstClick?.tabs).toHaveLength(2)
    expect(afterFirstClick?.tabs[1]?.panes[0]?.cwd).toBe(worktreePath)
    expect(afterFirstClick?.activeTabId).toBe(afterFirstClick?.tabs[1]?.id)

    // Clicking Open terminal again focuses the existing worktree tab instead of spawning another,
    // and deactivates any covering action output view.
    clearActionOutputSpy.mockClear()
    fireEvent.click(screen.getByRole('button', { name: /Open terminal/ }))
    expect(useTerminalStore.getState().groups['session-a']?.tabs).toHaveLength(2)
    expect(clearActionOutputSpy).toHaveBeenCalledWith('session-a')
  })
})
