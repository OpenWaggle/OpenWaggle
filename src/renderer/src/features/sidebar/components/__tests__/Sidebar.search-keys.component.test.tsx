import { act, fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useSessionStore } from '@/features/sessions/state'
import { renderWithQueryClient as render } from '@/test-utils/query-test-utils'
import { Sidebar } from '../Sidebar'
import {
  openSearch,
  resetSearchStores,
  searchField as field,
  typeQuery as type,
} from './Sidebar.search.test-utils'

const { navigateMock } = vi.hoisted(() => ({ navigateMock: vi.fn() }))

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigateMock,
  useRouter: () => ({ state: { location: { pathname: '/', search: {} } } }),
  useRouterState: (options: {
    readonly select: (state: { readonly location: { readonly pathname: string } }) => string
  }) => options.select({ location: { pathname: '/' } }),
}))

vi.mock('@/shell/useFullscreen', () => ({ useFullscreen: () => false }))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(
    (await import('./Sidebar.search.test-utils')).searchHostApi(),
  ),
}))

/** "audit" lists, in order: Audit the login, Audit worker, Run an audit, Reaudit cache, Fix the cache. */
function searchAudit() {
  render(<Sidebar />)
  openSearch()
  type('audit')
}

function press(key: string, times = 1) {
  for (let count = 0; count < times; count += 1) fireEvent.keyDown(field(), { key })
}

const highlighted = () => screen.queryByRole('option', { selected: true })

/** The Session stops being listed, as when it is archived or leaves a State chip's list. */
function removeSession(id: string) {
  act(() => {
    useChatStore.setState((state) => ({
      sessions: state.sessions.filter((session) => String(session.id) !== id),
    }))
    useSessionStore.setState((state) => ({
      sessions: state.sessions.filter((session) => String(session.id) !== id),
    }))
  })
}

beforeEach(() => {
  resetSearchStores()
  navigateMock.mockReset()
})

describe('the search list’s highlight (ADR 0093, decision 11)', () => {
  it('stops at the last row on ArrowDown and at the first on ArrowUp', () => {
    searchAudit()

    press('ArrowDown', 9)
    expect(highlighted()).toHaveTextContent('Fix the cache')

    press('ArrowUp', 9)
    expect(highlighted()).toHaveTextContent('Audit the login')
  })

  it('goes to the last row on ArrowUp when no row is highlighted yet', () => {
    searchAudit()

    press('ArrowUp')

    expect(highlighted()).toHaveTextContent('Fix the cache')
  })

  it('stays where it was when its Session leaves the list, so Enter opens no other match', () => {
    searchAudit()
    press('ArrowDown', 3)
    expect(highlighted()).toHaveTextContent('Run an audit')

    removeSession('word')

    expect(highlighted()).toHaveTextContent('Reaudit cache')
    expect(field()).toHaveAttribute('aria-activedescendant', highlighted()?.id)
    press('Enter')
    expect(navigateMock).toHaveBeenCalledWith(
      expect.objectContaining({ params: { sessionId: 'contains' } }),
    )
  })

  it('moves to the new last row when the last row leaves', () => {
    searchAudit()
    press('ArrowUp')

    removeSession('project-only')

    expect(highlighted()).toHaveTextContent('Reaudit cache')
  })

  it('starts without a highlight when the query changes', () => {
    searchAudit()
    press('ArrowDown')
    expect(highlighted()).not.toBeNull()

    type('cache')

    expect(highlighted()).toBeNull()
    expect(field()).not.toHaveAttribute('aria-activedescendant')
  })

  it('does nothing on the arrows or Enter when nothing matches', () => {
    render(<Sidebar />)
    openSearch()
    type('zzzz')

    press('ArrowDown')
    press('ArrowUp')
    press('Enter')

    expect(highlighted()).toBeNull()
    expect(field()).not.toHaveAttribute('aria-activedescendant')
    expect(navigateMock).not.toHaveBeenCalled()
  })

  it('leaves the keys to an IME while it composes', () => {
    searchAudit()

    fireEvent.keyDown(field(), { key: 'ArrowDown', isComposing: true })
    fireEvent.keyDown(field(), { key: 'Enter', isComposing: true })

    expect(highlighted()).toBeNull()
    expect(navigateMock).not.toHaveBeenCalled()
  })

  it('scrolls a row into view for the arrows, not for the pointer', () => {
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView')
    searchAudit()

    fireEvent.mouseEnter(screen.getByRole('option', { name: /Reaudit cache/ }))
    expect(highlighted()).toHaveTextContent('Reaudit cache')
    expect(scrollIntoView).not.toHaveBeenCalled()

    press('ArrowDown')
    expect(highlighted()).toHaveTextContent('Fix the cache')
    expect(scrollIntoView).toHaveBeenCalledOnce()
    scrollIntoView.mockRestore()
  })

  it('keeps the highlighted row an option of the list while it is renamed', () => {
    searchAudit()
    press('ArrowDown')
    const optionId = field().getAttribute('aria-activedescendant') ?? ''

    fireEvent.contextMenu(screen.getByRole('option', { selected: true }))
    fireEvent.click(screen.getByText('Rename session'))

    expect(screen.getByRole('textbox', { name: /title/i })).toBeInTheDocument()
    expect(document.getElementById(optionId)).toHaveAttribute('role', 'option')
    expect(field()).toHaveAttribute('aria-activedescendant', optionId)
  })
})
