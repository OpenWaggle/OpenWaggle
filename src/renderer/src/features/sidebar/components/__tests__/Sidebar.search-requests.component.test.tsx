import type { SessionId } from '@shared/types/brand'
import type {
  LinkedChangeRequestGlyph,
  SessionLinkedChangeRequestSummary,
} from '@shared/types/linked-change-request'
import { screen, waitFor } from '@testing-library/react'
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

/** What the Host answers a summaries read with, by Session id. */
const linked = vi.hoisted(() => new Map<string, unknown>())

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    ...(await import('./Sidebar.search.test-utils')).searchHostApi(),
    listLinkedChangeRequestSummaries: async (ids: readonly string[]) => ({
      summaries: ids.flatMap((id) => (linked.has(id) ? [linked.get(id)] : [])),
      truncated: false,
    }),
  }),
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

/** The Host links `requests` to the Session, for the sidebar's reads. */
function hostLinks(sessionId: SessionId, requests: readonly LinkedChangeRequestGlyph[]) {
  const [main = MAIN] = requests
  const summary: SessionLinkedChangeRequestSummary = {
    sessionId,
    requests,
    mainKey: main.key,
    workingWhileChecksRun: false,
  }
  linked.set(String(sessionId), summary)
}

/** The Session links `requests`, and the sidebar has read them already. */
function linkRequests(sessionId: SessionId, requests: readonly LinkedChangeRequestGlyph[]) {
  hostLinks(sessionId, requests)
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
  linked.clear()
  resetSearchStores()
  useSidebarChangeRequestStore.setState({
    rows: new Map(),
    host: null,
    linked: null,
    paletteQuery: '',
    paletteFound: [],
  })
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

  // Before review 1 the reader read only the listed Sessions (`Sidebar.tsx`,
  // `sessions={controller.listedSessions}`), so a Session only the Host found had no row to show.
  it('shows the request a Session the sidebar has not loaded was found by', async () => {
    const older = session('older', 'Unloaded work', ALPHA, 1)
    host.byId.set(String(older.id), older)
    host.pages.set('', { sessions: [older] })
    hostLinks(older.id, [MAIN, request('github', 12345, 'Fix the login flow')])
    render(<Sidebar />)
    openSearch()
    type('#12345')

    expect(await screen.findByText('Unloaded work')).toBeInTheDocument()
    await waitFor(() => expect(badge()).toHaveTextContent('#12345 Open +1'))
    expect(badge()).toHaveAttribute('title', '#12345 Fix the login flow')
  })

  // Before review 1 nothing searched the Host for the command palette's query, and the reader read
  // only the listed Sessions (`sessions={controller.listedSessions}`).
  it("searches the Host for the command palette's query and reads what it found", async () => {
    const older = session('older', 'Unloaded work', ALPHA, 1)
    host.byId.set(String(older.id), older)
    host.pages.set('', { sessions: [older] })
    hostLinks(older.id, [request('github', 12345, 'Fix the login flow')])
    render(<Sidebar />)
    useSidebarChangeRequestStore.getState().setPaletteQuery('#12345')

    await waitFor(() =>
      expect(useSidebarChangeRequestStore.getState().paletteFound.map(({ id }) => id)).toEqual([
        older.id,
      ]),
    )
    await waitFor(() =>
      expect(useSidebarChangeRequestStore.getState().rows.get(older.id)?.main.number).toBe(12345),
    )
  })
})
