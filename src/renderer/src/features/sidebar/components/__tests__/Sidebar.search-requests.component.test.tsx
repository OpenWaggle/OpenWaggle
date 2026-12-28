import type { SessionId } from '@shared/types/brand'
import type { LinkedChangeRequestGlyph } from '@shared/types/linked-change-request'
import { screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient as render } from '@/test-utils/query-test-utils'
import { useSidebarChangeRequestStore } from '../../state/sidebar-change-request-store'
import { Sidebar } from '../Sidebar'
import {
  ALPHA,
  host,
  openSearch,
  QUIET,
  resetSearchStores,
  resultTitles,
  session,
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

function request(provider: LinkedChangeRequestGlyph['provider'], number: number, title: string) {
  const glyph: LinkedChangeRequestGlyph = {
    key: `${String(provider)}:${String(number)}`,
    url: `https://example.test/acme/widgets/pull/${String(number)}`,
    provider,
    number,
    title,
    state: 'open',
    failedChecks: 0,
    reviewDecision: null,
    watch: null,
  }
  return glyph
}

const MAIN = request('github', 9, 'Main work')

function linkRequests(sessionId: SessionId, requests: readonly LinkedChangeRequestGlyph[]) {
  const rows = new Map(useSidebarChangeRequestStore.getState().rows)
  const [main = MAIN] = requests
  rows.set(sessionId, {
    sessionId,
    main,
    count: requests.length,
    workingWhileChecksRun: false,
    requests,
  })
  useSidebarChangeRequestStore.setState({ rows, linked: null })
}

const badge = () => document.querySelector('[data-qa="sidebar-search-change-request"]')

beforeEach(() => {
  resetSearchStores()
  useSidebarChangeRequestStore.setState({ rows: new Map(), host: null, linked: null })
})

// Before issue 702 story 16 the sidebar matched only titles and project names
// (`sidebarSessionMatchesText`), so none of these queries listed the Session.
describe('Sidebar search finds a Session by its linked change request (issue 702)', () => {
  it.each([
    { query: '#12345', titles: ['Quiet session'] },
    { query: '12345', titles: ['Quiet session'] },
    { query: '!12345', titles: [] },
    { query: '!45', titles: ['Run an audit'] },
    { query: 'login flow', titles: ['Quiet session'] },
    { query: 'ÜBER', titles: ['Run an audit'] },
  ])('$query lists $titles', ({ query, titles }) => {
    linkRequests(QUIET.id, [MAIN, request('github', 12345, 'Fix the login flow')])
    linkRequests(WORD.id, [request('gitlab', 45, 'Über cleanup')])
    render(<Sidebar />)
    openSearch()
    type(query)

    expect(resultTitles()).toEqual(titles)
  })

  it('shows the request the query matched in place of the main one', () => {
    linkRequests(QUIET.id, [MAIN, request('github', 12345, 'Fix the login flow')])
    render(<Sidebar />)
    openSearch()
    type('#12345')

    expect(badge()).toHaveTextContent('#12345 Open +1')
    expect(badge()).toHaveAttribute('title', '#12345 Fix the login flow')
  })

  it('asks the Host for a reference too short for a text search', async () => {
    const older = session('older', 'Unloaded work', ALPHA, 1)
    host.byId.set(String(older.id), older)
    host.pages.set('', { sessions: [older] })
    render(<Sidebar />)
    openSearch()
    type('#7')

    // The Host page lands after the 150ms debounce.
    expect(await screen.findByText('Unloaded work')).toBeInTheDocument()
  })
})
