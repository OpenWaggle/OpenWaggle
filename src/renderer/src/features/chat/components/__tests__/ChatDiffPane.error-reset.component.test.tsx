import { RepositoryPath, SessionId, WorkingPath } from '@shared/types/brand'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useUIStore } from '@/shell/ui-store'
import { ChatDiffPane } from '../ChatDiffPane'

const broken = vi.hoisted(() => new Set<string>())

/** A stand-in panel that throws while rendering a Session whose diff is broken. */
vi.mock('@/features/diff-panel/components', () => ({
  DiffPanel: ({ sessionId, refreshToken }: { sessionId: string; refreshToken?: number }) => {
    if (broken.has(sessionId)) throw new Error(`Cannot render the diff of ${sessionId}`)
    return (
      <div data-testid="diff-panel">
        {sessionId} token {String(refreshToken)}
      </div>
    )
  },
}))

function diffSection(sessionId: string, path = '/repo') {
  return {
    session: null,
    workingPath: WorkingPath(path),
    repositoryPath: RepositoryPath(path),
    sessionId: SessionId(sessionId),
    onSendMessage: async () => {},
  }
}

function pane(sessionId: string, path?: string) {
  return <ChatDiffPane section={diffSection(sessionId, path)} onClose={vi.fn()} />
}

/*
 * Item 5: once the Diff panel's boundary caught a render error for one Session, every other
 * Session, project or checkout showed the same error screen until Retry was clicked.
 */
describe('ChatDiffPane error boundary', () => {
  beforeEach(() => {
    broken.clear()
    useUIStore.setState({ diffRefreshKey: 1 })
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows the next Session’s diff after a Session whose diff failed', () => {
    broken.add('session-a')
    const { rerender } = render(pane('session-a'))
    expect(screen.getByRole('alert')).toHaveTextContent('Cannot render the diff of session-a')

    rerender(pane('session-b'))

    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByTestId('diff-panel')).toHaveTextContent('session-b')
  })

  it('shows another checkout of the same Session after its diff failed', () => {
    broken.add('session-a')
    const { rerender } = render(pane('session-a', '/repo'))
    expect(screen.getByRole('alert')).toBeInTheDocument()
    broken.clear()

    rerender(pane('session-a', '/other-repo'))

    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByTestId('diff-panel')).toHaveTextContent('session-a')
  })

  it('still catches a new Session’s own error, and Retry still renders again', () => {
    const { rerender } = render(pane('session-a'))
    broken.add('session-b')

    rerender(pane('session-b'))
    expect(screen.getByRole('alert')).toHaveTextContent('Cannot render the diff of session-b')

    broken.clear()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(screen.getByTestId('diff-panel')).toHaveTextContent('session-b')
  })

  it('keeps the error screen on a refresh of the same Session, and the panel on a refetch', () => {
    broken.add('session-a')
    const { container, rerender } = render(pane('session-a'))
    useUIStore.setState({ diffRefreshKey: 2 })
    rerender(pane('session-a'))
    expect(screen.getByRole('alert')).toBeInTheDocument()

    broken.clear()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    const panel = container.querySelector('[data-testid="diff-panel"]')
    useUIStore.setState({ diffRefreshKey: 3 })
    rerender(pane('session-a'))

    // The same node took the new token: a refetch does not remount the panel.
    expect(container.querySelector('[data-testid="diff-panel"]')).toBe(panel)
    expect(panel).toHaveTextContent('token 3')
  })
})
