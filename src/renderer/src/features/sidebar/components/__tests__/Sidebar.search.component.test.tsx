import type { LinkedChangeRequestGlyph } from '@shared/types/linked-change-request'
import { fromPartial } from '@total-typescript/shoehorn'
import { fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { renderWithQueryClient as render } from '@/test-utils/query-test-utils'
import { useSidebarChangeRequestStore } from '../../state/sidebar-change-request-store'
import { useSidebarFilterStore } from '../../state/sidebar-filter-store'
import { Sidebar } from '../Sidebar'
import {
  ALPHA,
  host,
  openSearch,
  resetSearchStores,
  resultTitles,
  searchField as field,
  session,
  typeQuery as type,
  WORD,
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

const options = () =>
  within(screen.getByRole('listbox', { name: 'Sessions' })).queryAllByRole('option')

beforeEach(() => {
  resetSearchStores()
  useSidebarChangeRequestStore.setState({ rows: new Map(), host: null, linked: null })
  navigateMock.mockReset()
})

describe('Sidebar search lists, it does not narrow (ADR 0093, decision 11)', () => {
  it('takes the place of the session sections while a query is set, keeping Pages, and Escape brings them back', () => {
    render(<Sidebar />)
    openSearch()
    expect(screen.getByRole('region', { name: 'Projects' })).toBeInTheDocument()

    type('audit')

    expect(screen.getByRole('region', { name: 'Search results' })).toBeInTheDocument()
    for (const section of ['Projects', 'Chats']) {
      expect(screen.queryByRole('region', { name: section })).toBeNull()
    }
    // Pages and the toolbar stay in place while searching.
    expect(screen.getByRole('region', { name: 'Pages' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New session' })).toBeInTheDocument()

    fireEvent.keyDown(field(), { key: 'Escape' })

    expect(screen.queryByRole('region', { name: 'Search results' })).toBeNull()
    expect(screen.getByRole('region', { name: 'Projects' })).toBeInTheDocument()
    expect(field()).not.toHaveFocus()
    expect(useSidebarFilterStore.getState()).toMatchObject({ query: '' })
  })

  it('ranks best match first, then most recent, matching titles and project names', () => {
    render(<Sidebar />)
    openSearch()
    type('Audit')

    expect(resultTitles()).toEqual([
      'Audit the login',
      'Audit worker',
      'Run an audit',
      'Reaudit cache',
      'Fix the cache',
    ])
  })

  it('names each row’s project, and lists a matching Worker naming its parent', () => {
    render(<Sidebar />)
    openSearch()
    type('audit')

    const place = (title: string) =>
      screen
        .getByRole('option', { name: new RegExp(title) })
        .querySelector('[data-qa="sidebar-search-result-place"]')?.textContent
    expect(place('Run an audit')).toBe('beta')
    expect(place('Fix the cache')).toBe('audit-tools')
    expect(place('Audit worker')).toBe('Spawned by Audit the login · alpha')
  })

  it('says so on one line when nothing matches', () => {
    render(<Sidebar />)
    openSearch()
    type('zz')

    expect(options()).toHaveLength(0)
    expect(screen.getByText('No sessions match')).toBeInTheDocument()
  })

  it('renders a non-interactive change-request badge with GitLab !N syntax and no nested button inside role="option"', () => {
    const target = useChatStore.getState().sessions.find((item) => item.title === 'Run an audit')
    if (target === undefined) throw new Error('Expected seeded audit session')
    const main = fromPartial<LinkedChangeRequestGlyph>({
      provider: 'gitlab',
      url: 'https://gitlab.com/o/r/-/merge_requests/42',
      number: 42,
      // A glyph always carries its title, null before the Host read the request.
      title: null,
      state: 'open',
    })
    useSidebarChangeRequestStore.setState({
      rows: new Map([
        [
          target.id,
          {
            sessionId: target.id,
            main,
            count: 1,
            workingWhileChecksRun: false,
            requests: [main],
          },
        ],
      ]),
      host: null,
      linked: null,
    })

    render(<Sidebar />)
    openSearch()
    type('Run an audit')

    const option = screen.getByRole('option', { name: /Run an audit/ })
    const badge = option.querySelector('[data-qa="sidebar-search-change-request"]')
    expect(badge).not.toBeNull()
    expect(badge?.textContent).toBe('!42 Open')
    expect(option.querySelectorAll('button')).toHaveLength(0)
  })

  it('moves a highlight with the arrows while focus stays in the field, and Enter opens it', () => {
    render(<Sidebar />)
    openSearch()
    type('audit')
    expect(field()).not.toHaveAttribute('aria-activedescendant')
    expect(field()).toHaveAttribute('aria-expanded', 'true')

    fireEvent.keyDown(field(), { key: 'ArrowDown' })
    fireEvent.keyDown(field(), { key: 'ArrowDown' })
    fireEvent.keyDown(field(), { key: 'ArrowDown' })
    fireEvent.keyDown(field(), { key: 'ArrowUp' })

    const highlighted = screen.getByRole('option', { selected: true })
    expect(highlighted).toHaveTextContent('Audit worker')
    expect(field()).toHaveAttribute('aria-activedescendant', highlighted.id)
    expect(field()).toHaveFocus()

    fireEvent.keyDown(field(), { key: 'Enter' })

    expect(navigateMock).toHaveBeenCalledWith(
      expect.objectContaining({ params: { sessionId: 'worker' } }),
    )
  })

  it('opens the best match on Enter before any row is highlighted', () => {
    render(<Sidebar />)
    openSearch()
    type('audit')

    fireEvent.keyDown(field(), { key: 'Enter' })

    expect(navigateMock).toHaveBeenCalledWith(
      expect.objectContaining({ params: { sessionId: 'starts' } }),
    )
  })

  it('opens a row on a click and marks the open Session as current', () => {
    useChatStore.setState({ activeSessionId: WORD.id })
    render(<Sidebar />)
    openSearch()
    type('audit')

    expect(screen.getByRole('option', { name: /Run an audit/ })).toHaveAttribute(
      'aria-current',
      'true',
    )
    fireEvent.click(screen.getByRole('option', { name: /Reaudit cache/ }))
    expect(navigateMock).toHaveBeenCalledWith(
      expect.objectContaining({ params: { sessionId: 'contains' } }),
    )
  })

  it('offers the row’s menu on a right-click', () => {
    render(<Sidebar />)
    openSearch()
    type('audit')

    fireEvent.contextMenu(screen.getByRole('option', { name: /Run an audit/ }))

    expect(screen.getByText('Rename session')).toBeInTheDocument()
    expect(screen.getByText('Pin session')).toBeInTheDocument()
  })

  it('adds a Host page after the rows on screen, ranked among itself, and pages on scroll', async () => {
    const lateBest = session('late-best', 'Audit from the Host', ALPHA, 100)
    const lateOther = session('late-other', 'Host reaudit', ALPHA, 90)
    const nextPage = session('next-page', 'Audit, page two', ALPHA, 200)
    for (const entry of [lateBest, lateOther, nextPage]) host.byId.set(String(entry.id), entry)
    host.pages.set('', { sessions: [lateOther, lateBest], nextCursor: 'page-2' })
    host.pages.set('page-2', { sessions: [nextPage] })
    render(<Sidebar />)
    openSearch()
    type('audit')
    fireEvent.keyDown(field(), { key: 'ArrowDown' })
    fireEvent.keyDown(field(), { key: 'ArrowDown' })
    const shown = resultTitles()

    // The Host page lands after the 150ms debounce.
    expect(await screen.findByText('Audit from the Host')).toBeInTheDocument()

    expect(resultTitles()).toEqual([...shown, 'Audit from the Host', 'Host reaudit'])
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent('Audit worker')

    const scroller = screen.getByRole('listbox', { name: 'Sessions' }).parentElement
    fireEvent.scroll(scroller ?? document.body)

    expect(await screen.findByText('Audit, page two')).toBeInTheDocument()
    expect(resultTitles()).toEqual([
      ...shown,
      'Audit from the Host',
      'Host reaudit',
      'Audit, page two',
    ])
  })
})
