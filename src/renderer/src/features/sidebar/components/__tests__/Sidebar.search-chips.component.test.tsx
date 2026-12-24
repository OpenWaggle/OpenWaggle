import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { act, fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useSessionStatusStore, useSessionStore } from '@/features/sessions/state'
import { renderWithQueryClient as render } from '@/test-utils/query-test-utils'
import { useSidebarFilterStore } from '../../state/sidebar-filter-store'
import { Sidebar } from '../Sidebar'
import {
  CONTAINS,
  QUIET,
  resetSearchStores,
  resultTitles,
  searchField as field,
  session,
  STARTS,
  typeQuery as type,
  WORD,
} from './Sidebar.search.test-utils'

const querySessionControlMock = vi.fn()

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useRouter: () => ({ state: { location: { pathname: '/', search: {} } } }),
  useRouterState: (options: {
    readonly select: (state: { readonly location: { readonly pathname: string } }) => string
  }) => options.select({ location: { pathname: '/' } }),
}))

vi.mock('@/shell/useFullscreen', () => ({ useFullscreen: () => false }))

vi.mock('@/shared/lib/ipc', async () => {
  const { searchHostApi } = await import('./Sidebar.search.test-utils')
  const { preloadApi } = await import('@/test-utils/preload-api')
  return {
    api: preloadApi({
      ...searchHostApi(),
      querySessionControl: (...args: unknown[]) => querySessionControlMock(...args),
    }),
  }
})

beforeEach(() => {
  querySessionControlMock.mockReset()
  resetSearchStores()
})

describe('a State chip opens the search list over listed rows (ADR 0093, decision 12)', () => {
  function seedStatuses() {
    useSessionStatusStore.setState({
      statuses: new Map([
        [CONTAINS.id, 'error'],
        [WORD.id, 'error'],
        [QUIET.id, 'working'],
      ]),
      completedAt: new Map(),
      lastVisitedAt: new Map(),
      phases: new Map(),
    })
  }

  it('lists its state most recent first, focused, and the chip again brings the sections back', () => {
    seedStatuses()
    render(<Sidebar />)
    const chip = screen.getByRole('button', { name: 'Show sessions: Run failed, 2' })

    fireEvent.click(chip)

    expect(resultTitles()).toEqual(['Reaudit cache', 'Run an audit'])
    expect(field()).toHaveFocus()
    expect(chip).toHaveAttribute('aria-pressed', 'true')

    type('run')
    expect(resultTitles()).toEqual(['Run an audit'])
    expect(querySessionControlMock).not.toHaveBeenCalled()

    fireEvent.click(chip)

    expect(screen.queryByRole('region', { name: 'Search results' })).toBeNull()
    expect(screen.getByRole('region', { name: 'Projects' })).toBeInTheDocument()
    expect(useSidebarFilterStore.getState()).toMatchObject({ query: '', activeState: null })
  })

  it('closes on Escape too', () => {
    seedStatuses()
    render(<Sidebar />)
    fireEvent.click(screen.getByRole('button', { name: 'Show sessions: Working, 1' }))

    fireEvent.keyDown(field(), { key: 'Escape' })

    expect(screen.getByRole('region', { name: 'Projects' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Show sessions: Working, 1' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  it('keeps its chip at zero while its list is open', () => {
    seedStatuses()
    render(<Sidebar />)
    fireEvent.click(screen.getByRole('button', { name: 'Show sessions: Working, 1' }))

    act(() => {
      useSessionStatusStore.setState({
        statuses: new Map([
          [CONTAINS.id, 'error'],
          [WORD.id, 'error'],
        ]),
      })
    })

    expect(screen.getByRole('button', { name: 'Show sessions: Working, 0' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByText('No sessions match')).toBeInTheDocument()
  })

  /** Regression guard for #696/#744: hidden Workers must never inflate a chip or enter its list. */
  it('excludes hidden Workers and includes Chats and Done sessions matching listed rows', () => {
    const chat = {
      ...session('chat-done', 'Finished chat', null, 80),
      chatFolderPath: '/home/.openwaggle/chats/chat-done',
    } satisfies SessionSummary
    const current = useChatStore.getState().sessions
    useChatStore.setState({ sessions: [...current, chat] })
    useSessionStore.setState({ sessions: [...current, chat] })
    useSessionStatusStore.setState({
      statuses: new Map([
        [SessionId('worker'), 'completed'],
        [STARTS.id, 'completed'],
        [chat.id, 'completed'],
      ]),
      completedAt: new Map([
        [SessionId('worker'), 10],
        [STARTS.id, 10],
        [chat.id, 10],
      ]),
      lastVisitedAt: new Map(),
      phases: new Map(),
    })

    render(<Sidebar />)

    const doneChip = screen.getByRole('button', {
      name: 'Show sessions: Finished while you were away, 2',
    })
    fireEvent.click(doneChip)

    expect(resultTitles()).toEqual(['Finished chat', 'Audit the login'])
  })
})
