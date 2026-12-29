import { SessionId } from '@shared/types/brand'
import type { LinkedChangeRequestGlyph } from '@shared/types/linked-change-request'
import type { SessionSummary } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { useSidebarChangeRequestStore } from '@/features/sidebar/state'
import { useUIStore } from '@/shell/ui-store'
import { COLD_IMPORT_TIMEOUT_MS } from '@/test-utils/cold-import'
import { installModalDialogStub } from '@/test-utils/modal-dialog'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

/*
 * Only the preload and the router are replaced; the session, preference, UI and sidebar change
 * request stores are the real ones, as the sidebar's read fills them.
 */
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    listExtensionContributions: vi.fn(async () => ({ projectPaths: [], entries: [] })),
  }),
}))
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useRouter: () => ({ state: { location: { pathname: '/', search: {} } } }),
  useRouterState: ({ select }: { select: (state: unknown) => unknown }) =>
    select({ location: { pathname: '/' } }),
}))

function session(id: string, title: string, updatedAt: number) {
  return {
    id: SessionId(id),
    title,
    projectPath: '/repo',
    createdAt: 1,
    updatedAt,
  } satisfies SessionSummary
}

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

// Twelve newer Sessions keep the linked one out of the palette's recent list.
const RECENT = Array.from({ length: 12 }, (_, at) => session(`recent-${String(at)}`, 'Recent', 100))
const LINKED = session('linked', 'Older work', 1)
const OTHER = session('other', 'Merge request work', 2)
/** A Session the window never loaded, which the sidebar's Host search finds for the palette. */
const UNLOADED = session('unloaded', 'Unloaded work', 0)

function link(target: SessionSummary, requests: readonly LinkedChangeRequestGlyph[]) {
  const rows = new Map(useSidebarChangeRequestStore.getState().rows)
  const [main] = requests
  if (main === undefined) return
  rows.set(target.id, {
    sessionId: target.id,
    main,
    count: requests.length,
    workingWhileChecksRun: false,
    requests,
  })
  useSidebarChangeRequestStore.setState({ rows })
}

async function renderPalette(query: string) {
  const { GlobalCommandPalette } = await import('../GlobalCommandPalette')
  const view = renderWithQueryClient(<GlobalCommandPalette />)
  fireEvent.change(screen.getByRole('combobox', { name: 'Search commands' }), {
    target: { value: query },
  })
  return view
}

/** The options of the two Sessions with linked requests, title then description. */
const sessionOptions = () =>
  screen
    .queryAllByRole('option')
    .map((option) => option.textContent)
    .filter((text) =>
      [LINKED.title, OTHER.title, UNLOADED.title].some((title) => text.startsWith(title)),
    )

const initialSessions = useSessionStore.getInitialState()
const initialPreferences = usePreferencesStore.getInitialState()
const initialUI = useUIStore.getInitialState()

// Before issue 702 story 16 the palette matched only the twelve recent Sessions' titles and projects.
describe('GlobalCommandPalette finds a Session by its linked change request (issue 702)', () => {
  beforeAll(async () => {
    await import('../GlobalCommandPalette')
    installModalDialogStub()
    Element.prototype.scrollIntoView ??= function scrollIntoView() {}
  }, COLD_IMPORT_TIMEOUT_MS)

  beforeEach(() => {
    usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS, projectPath: '/repo' } })
    useSessionStore.setState({ sessions: [...RECENT, LINKED, OTHER] })
    useUIStore.setState({ commandSurface: 'commands' })
    useSidebarChangeRequestStore.setState({
      rows: new Map(),
      host: null,
      linked: null,
      paletteQuery: '',
      paletteFound: [],
    })
    link(LINKED, [request('github', 12345, 'Fix the login flow')])
    link(OTHER, [request('gitlab', 45, 'Fix the build')])
  })

  afterEach(() => {
    useSessionStore.setState(initialSessions, true)
    usePreferencesStore.setState(initialPreferences, true)
    useUIStore.setState(initialUI, true)
  })

  it.each([
    { query: '#12345', shown: ['Older work#12345 Fix the login flow'] },
    { query: '!45', shown: ['Merge request work!45 Fix the build'] },
    { query: '#45', shown: [] },
    // Title matches, the most recently updated first.
    {
      query: 'fix the',
      shown: ['Merge request work!45 Fix the build', 'Older work#12345 Fix the login flow'],
    },
  ])('$query lists $shown', async ({ query, shown }) => {
    await renderPalette(query)

    expect(sessionOptions()).toEqual(shown)
  })

  // Fails without the unmount effect (`useEffect(() => () => setPaletteQuery(''), …)`): the sidebar
  // would go on searching the Host and reading requests for a palette that is gone.
  it('takes its query back from the sidebar when it closes', async () => {
    const view = await renderPalette('#24680')
    expect(useSidebarChangeRequestStore.getState().paletteQuery).toBe('#24680')

    view.unmount()

    expect(useSidebarChangeRequestStore.getState().paletteQuery).toBe('')
  })

  // Fails when the palette matches only the window's loaded Sessions
  // (`createLinkedRequestSessionItems({ sessions, ... })`), so the Host's find never reaches it.
  it('lists a Session only the Host found, by the requests the sidebar read for it', async () => {
    await renderPalette('#24680')

    // The palette hands its query to the sidebar, which searches the Host and reads the requests.
    expect(useSidebarChangeRequestStore.getState().paletteQuery).toBe('#24680')
    useSidebarChangeRequestStore.getState().setPaletteFound([UNLOADED])
    link(UNLOADED, [request('github', 24680, 'Ship the old fix')])
    await waitFor(() => expect(sessionOptions()).toEqual(['Unloaded work#24680 Ship the old fix']))
  })
})
