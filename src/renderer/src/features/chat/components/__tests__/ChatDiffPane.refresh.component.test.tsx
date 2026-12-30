import { RepositoryPath, SessionId, WorkingPath } from '@shared/types/brand'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MIN_REFRESH_SPIN_MS } from '@/shared/hooks/useRefreshFeedback'
import { useUIStore } from '@/shell/ui-store'
import { ChatDiffPane } from '../ChatDiffPane'

const diffPanelControls = vi.hoisted(() => {
  const controls: { onRefreshingChange: ((refreshing: boolean) => void) | null } = {
    onRefreshingChange: null,
  }
  return controls
})

vi.mock('@/features/diff-panel/components', () => ({
  DiffPanel: ({
    refreshToken,
    onRefreshingChange,
  }: {
    readonly refreshToken?: number
    readonly onRefreshingChange?: (refreshing: boolean) => void
  }) => {
    diffPanelControls.onRefreshingChange = onRefreshingChange ?? null
    return <div data-testid="diff-panel">token {String(refreshToken)}</div>
  },
}))

function diffSection() {
  return {
    session: null,
    workingPath: WorkingPath('/repo'),
    repositoryPath: RepositoryPath('/repo'),
    sessionId: SessionId('session-a'),
    onSendMessage: async () => {},
  }
}

describe('ChatDiffPane refresh', () => {
  beforeEach(() => {
    useUIStore.setState({ diffRefreshKey: 1 })
  })

  it('passes the refresh key as data rather than remounting the panel', () => {
    const { container, rerender } = render(
      <ChatDiffPane section={diffSection()} onClose={vi.fn()} />,
    )
    const firstNode = container.querySelector('[data-testid="diff-panel"]')
    expect(screen.getByTestId('diff-panel')).toHaveTextContent('token 1')

    useUIStore.setState({ diffRefreshKey: 2 })
    rerender(<ChatDiffPane section={diffSection()} onClose={vi.fn()} />)

    // The same DOM node survived the refresh, and the new token reached the panel as a prop.
    expect(container.querySelector('[data-testid="diff-panel"]')).toBe(firstNode)
    expect(screen.getByTestId('diff-panel')).toHaveTextContent('token 2')
  })

  it('spins the refresh icon on click and while the diff panel reports refreshing', () => {
    vi.useFakeTimers()
    try {
      render(<ChatDiffPane section={diffSection()} onClose={vi.fn()} />)
      const button = screen.getByRole('button', { name: 'Refresh diff' })
      expect(button.querySelector('svg')).not.toHaveClass('animate-spin')

      fireEvent.click(button)
      expect(button.querySelector('svg')).toHaveClass('animate-spin')

      act(() => {
        diffPanelControls.onRefreshingChange?.(true)
        vi.advanceTimersByTime(MIN_REFRESH_SPIN_MS + 100)
      })
      expect(button).toHaveAttribute('aria-busy', 'true')
      expect(button.querySelector('svg')).toHaveClass('animate-spin')

      act(() => {
        diffPanelControls.onRefreshingChange?.(false)
      })
      expect(button).toHaveAttribute('aria-busy', 'false')
      expect(button.querySelector('svg')).not.toHaveClass('animate-spin')
    } finally {
      vi.useRealTimers()
    }
  })
})
