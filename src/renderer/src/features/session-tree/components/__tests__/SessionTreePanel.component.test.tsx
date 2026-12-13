import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SessionTreePanel } from '../SessionTreePanel'

const panelControllerMock = vi.hoisted(() => ({
  onClose: vi.fn(),
}))

vi.mock('../../hooks/useSessionTreePanelController', () => ({
  useSessionTreePanelController: (onClose: () => void) => ({
    header: { onClose },
    filters: {
      filterMode: 'default',
      searchQuery: '',
      onFilterModeChange: vi.fn(),
      onSearchQueryChange: vi.fn(),
    },
    content: {
      rowActions: {
        focusIndex: vi.fn(),
        selectNode: vi.fn(),
        toggleNodeExpanded: vi.fn(),
      },
      rowRefs: { current: new Map() },
      scrollContainerRef: { current: null },
      loadFailure: null,
      searchActive: false,
      showTreeScrollToBottom: false,
      tree: null,
      treeRowsRef: { current: null },
      view: null,
      onScrollToTreeBottom: vi.fn(),
      onTreeScroll: vi.fn(),
      onRetryLoad: vi.fn(),
    },
  }),
}))

describe('SessionTreePanel', () => {
  it('composes the header, filters, and its loading state under a labelled panel', () => {
    render(<SessionTreePanel sessionId="session-1" onClose={panelControllerMock.onClose} />)

    expect(screen.getByRole('region', { name: 'Session Tree' })).toBeInTheDocument()
    expect(screen.getByText('Session Tree')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('Search nodes')).toBeInTheDocument()
    expect(screen.getByRole('status', { name: 'Loading Session Tree' })).toHaveTextContent(
      'Loading Session Tree…',
    )
  })

  // #547: a Session switch opens a remembered Session Tree at once, even where it cannot apply.
  it('says it is available after the first message when no Session is open', () => {
    render(<SessionTreePanel sessionId={null} onClose={panelControllerMock.onClose} />)

    expect(screen.getByText('Available after the first message')).toBeInTheDocument()
    expect(screen.queryByRole('status')).toBeNull()
  })
})
