import { act, fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useSessionStatusStore } from '@/features/sessions/state'
import {
  renderHookWithQueryClient,
  renderWithQueryClient as render,
} from '@/test-utils/query-test-utils'
import { useSidebarState } from '../../hooks/useSidebarState'
import { useSidebarFilterStore } from '../../state/sidebar-filter-store'
import { Sidebar } from '../Sidebar'
import {
  CONTAINS,
  QUIET,
  resetSearchStores,
  resultTitles,
  searchField as field,
  typeQuery as type,
  WORD,
} from './Sidebar.search.test-utils'

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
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

beforeEach(() => {
  resetSearchStores()
})

describe('the sections are never narrowed (ADR 0091)', () => {
  it('lists every Session in the sections while a query is set', () => {
    useSidebarFilterStore.setState({ query: 'audit', activeState: 'error' })
    const { result } = renderHookWithQueryClient(() => useSidebarState())

    const projectRows = result.current.sessionGroups.projects.flatMap((group) =>
      group.sessions.map((entry) => String(entry.id)),
    )
    // Every Session but the Worker, which lives in the Hive panel (ADR 0051).
    expect(projectRows.sort()).toEqual(['contains', 'project-only', 'quiet', 'starts', 'word'])
    expect(result.current.search.results.map((entry) => String(entry.id))).toEqual([])
  })
})

describe('a State chip opens the search list (ADR 0091, decision 12)', () => {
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
})
