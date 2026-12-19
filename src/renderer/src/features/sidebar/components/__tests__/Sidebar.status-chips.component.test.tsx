import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useProviderStore } from '@/features/providers/state'
import { useSessionStatusStore, useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { useUIStore } from '@/shell/ui-store'
import { renderWithQueryClient as render } from '@/test-utils/query-test-utils'
import { usePinnedSessionsStore } from '../../state/pinned-sessions-store'
import { useSidebarFilterStore } from '../../state/sidebar-filter-store'
import { DEFAULT_DETAILED_ROWS } from '../../state/sidebar-view-fields'
import { useSidebarViewStore } from '../../state/sidebar-view-store'
import { Sidebar } from '../Sidebar'

const { navigateMock, routerState } = vi.hoisted(() => ({
  navigateMock: vi.fn(),
  routerState: { pathname: '/' },
}))

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigateMock,
  useRouter: () => ({ state: { location: { pathname: routerState.pathname, search: {} } } }),
  useRouterState: (options: {
    readonly select: (state: { readonly location: { readonly pathname: string } }) => string
  }) => options.select({ location: { pathname: routerState.pathname } }),
}))

vi.mock('@/shell/useFullscreen', () => ({ useFullscreen: () => false }))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getGitStatus: vi.fn(),
    onGitWorkingTreeChanged: () => () => {},
    listPinnedSessions: vi.fn(async () => []),
    openPath: vi.fn(),
    querySessionControl: vi.fn(async () => ({
      contractVersion: 2,
      requestId: 'interrupted-count',
      outcome: { operation: 'list', sessions: [], totalCount: 0 },
    })),
    showConfirm: vi.fn(),
    updateSettings: vi.fn(),
  }),
}))

const ALPHA = '/repo/alpha'
const BETA = '/repo/beta'

const WORKING_ID = SessionId('session-working')
const ERROR_ID = SessionId('session-error')
const INPUT_ID = SessionId('session-input')
const IDLE_ID = SessionId('session-idle')
const BETA_ERROR_ID = SessionId('session-beta-error')

function session(id: SessionId, title: string, projectPath: string, updatedAt: number) {
  return { id, title, projectPath, createdAt: 1, updatedAt } satisfies SessionSummary
}

function makeSessions() {
  return [
    session(WORKING_ID, 'Working session', ALPHA, 50),
    session(ERROR_ID, 'Failed session', ALPHA, 40),
    session(INPUT_ID, 'Question session', ALPHA, 30),
    session(IDLE_ID, 'Quiet session', ALPHA, 20),
    session(BETA_ERROR_ID, 'Other project failure', BETA, 10),
  ] satisfies SessionSummary[]
}

/** Statuses spread across two projects, so a chip's list has to reach beyond one group. */
function seedStatuses() {
  useSessionStatusStore.setState({
    statuses: new Map([
      [WORKING_ID, 'working'],
      [ERROR_ID, 'error'],
      [INPUT_ID, 'awaiting-input'],
      [BETA_ERROR_ID, 'error'],
    ]),
    completedAt: new Map(),
    lastVisitedAt: new Map(),
    phases: new Map([[WORKING_ID, 'Refactoring']]),
  })
}

function resetStores() {
  const sessions = makeSessions()
  usePreferencesStore.setState({
    ...usePreferencesStore.getInitialState(),
    settings: {
      ...DEFAULT_SETTINGS,
      projectPath: ALPHA,
      selectedModel: SupportedModelId('openai/gpt-5'),
      recentProjects: [ALPHA, BETA],
    },
    isLoaded: true,
  })
  useProviderStore.setState({
    ...useProviderStore.getInitialState(),
    baseProviderModels: [],
    providerModels: [],
  })
  useChatStore.setState({
    sessions,
    sessionById: new Map(),
    missingSessionIds: new Set(),
    draftSession: null,
    activeSessionId: null,
    activeSession: null,
    error: null,
  })
  useSessionStore.setState({
    ...useSessionStore.getInitialState(),
    sessions,
    activeSessionTree: null,
    activeWorkspace: null,
    draftBranch: null,
  })
  useSessionStatusStore.setState({
    statuses: new Map(),
    completedAt: new Map(),
    lastVisitedAt: new Map(),
    phases: new Map(),
  })
  useUIStore.setState({ ...useUIStore.getInitialState(), sidebarOpen: true })
  usePinnedSessionsStore.setState({ pins: [], sortMode: 'manual' })
  useSidebarFilterStore.setState(useSidebarFilterStore.getInitialState())
  useSidebarViewStore.setState({
    sessionSortMode: 'recent',
    projectExpandedByPath: {},
    detailedRows: DEFAULT_DETAILED_ROWS,
  })
}

/**
 * QA hooks are `data-qa`, shared with the prototype-diff harness, so a selector proven in one
 * place works in the other. Testing Library's default attribute is left alone because other
 * suites rely on `data-testid` from their mocks.
 */
const qa = (name: string) => [...document.querySelectorAll(`[data-qa="${name}"]`)]

const chipGroup = () => screen.getByRole('group', { name: 'Show sessions by state' })
const chipNames = () =>
  within(chipGroup())
    .getAllByRole('button')
    .map((button) => button.getAttribute('aria-label'))
const rowTitles = () => qa('sidebar-session-row').map((row) => row.textContent ?? '')
const resultTitles = () => qa('sidebar-search-result-title').map((title) => title.textContent ?? '')

describe('Sidebar status chips and project pips', () => {
  beforeEach(() => {
    resetStores()
  })

  /**
   * A chip is a summary of what is happening, not a fixed toolbar. Idle is excluded because a
   * count of "nothing is happening" would be the largest number in the sidebar and the least
   * useful, and it cannot be acted on.
   */
  it('shows a chip only for states that are present, and never for idle', () => {
    seedStatuses()
    render(<Sidebar />)

    expect(chipNames()).toEqual([
      'Show sessions: Needs your input, 1',
      'Show sessions: Run failed, 2',
      'Show sessions: Working, 1',
    ])
    expect(chipNames().some((label) => label?.includes('Idle'))).toBe(false)
  })

  it('renders no chip group at all when every session is idle', () => {
    render(<Sidebar />)

    expect(screen.queryByRole('group', { name: 'Show sessions by state' })).not.toBeInTheDocument()
  })

  /**
   * The point of the chips: one click lists a state wherever it lives, including in projects the
   * user has not expanded (ADR 0091, decision 12).
   */
  it('opens the search list limited to its state, across every project', () => {
    seedStatuses()
    render(<Sidebar />)

    fireEvent.click(
      within(chipGroup()).getByRole('button', { name: 'Show sessions: Run failed, 2' }),
    )

    expect(resultTitles()).toEqual(['Failed session', 'Other project failure'])
    expect(screen.queryByRole('region', { name: 'Projects' })).toBeNull()
    expect(screen.getByRole('combobox', { name: 'Search sessions' })).toHaveFocus()
  })

  it('keeps every chip visible while one is active, so another state is one click away', () => {
    seedStatuses()
    render(<Sidebar />)

    fireEvent.click(
      within(chipGroup()).getByRole('button', { name: 'Show sessions: Run failed, 2' }),
    )

    expect(chipNames()).toEqual([
      'Show sessions: Needs your input, 1',
      'Show sessions: Run failed, 2',
      'Show sessions: Working, 1',
    ])
  })

  it('reports the active chip as pressed', () => {
    seedStatuses()
    render(<Sidebar />)

    const chip = within(chipGroup()).getByRole('button', { name: 'Show sessions: Working, 1' })
    expect(chip).toHaveAttribute('aria-pressed', 'false')

    fireEvent.click(chip)

    expect(
      within(chipGroup()).getByRole('button', { name: 'Show sessions: Working, 1' }),
    ).toHaveAttribute('aria-pressed', 'true')
  })

  it('clicking the active chip again brings the sections back', () => {
    seedStatuses()
    render(<Sidebar />)

    fireEvent.click(within(chipGroup()).getByRole('button', { name: 'Show sessions: Working, 1' }))
    fireEvent.click(within(chipGroup()).getByRole('button', { name: 'Show sessions: Working, 1' }))

    expect(useSidebarFilterStore.getState().activeState).toBeNull()
    expect(screen.queryByRole('region', { name: 'Search results' })).toBeNull()
    expect(rowTitles().some((text) => text.includes('Quiet session'))).toBe(true)
    expect(screen.getByRole('button', { name: 'Search' })).toBeInTheDocument()
  })

  it('lets typing narrow the list within the chip', () => {
    seedStatuses()
    render(<Sidebar />)

    fireEvent.click(
      within(chipGroup()).getByRole('button', { name: 'Show sessions: Run failed, 2' }),
    )
    fireEvent.change(screen.getByRole('combobox', { name: 'Search sessions' }), {
      target: { value: 'other' },
    })

    expect(resultTitles()).toEqual(['Other project failure'])
  })

  /**
   * A project heading answers "is there anything in here for me" without being expanded, which
   * is the whole point of collapsing one.
   */
  it('shows roll-up pips with counts and accessible names', () => {
    seedStatuses()
    render(<Sidebar />)

    const pips = qa('sidebar-pip')
    const labels = pips.map((pip) => pip.getAttribute('aria-label'))

    expect(labels).toContain('Needs your input: 1')
    expect(labels).toContain('Run failed: 1')
    expect(labels).toContain('Working: 1')
  })

  it('pairs every pip colour with a count, so colour is never the only cue', () => {
    seedStatuses()
    render(<Sidebar />)

    for (const pip of qa('sidebar-pip')) {
      expect(pip.textContent?.trim()).toMatch(/^\d+$/)
      expect(pip.getAttribute('aria-label')).toBeTruthy()
    }
  })

  /**
   * Restricted to the loud and in-flight tiers. A heading reporting finished or idle sessions
   * does not answer the question the heading exists to answer.
   */
  it('leaves quiet states out of the roll-up', () => {
    useSessionStatusStore.setState({
      statuses: new Map([[IDLE_ID, 'completed']]),
      completedAt: new Map([[IDLE_ID, 5]]),
      lastVisitedAt: new Map(),
      phases: new Map(),
    })
    render(<Sidebar />)

    expect(qa('sidebar-pip')).toHaveLength(0)
  })

  it('falls back to a session count when a project has nothing to report', () => {
    render(<Sidebar />)

    const counts = qa('sidebar-project-count').map((el) => el.textContent)
    expect(counts).toContain('4')
  })

  /** The agent's phase, kept from the event that used to discard it. */
  it('names what the agent is doing on an in-flight row', () => {
    seedStatuses()
    render(<Sidebar />)

    const working = qa('sidebar-session-row').find((row) =>
      row.textContent?.includes('Working session'),
    )

    expect(working?.textContent).toContain('Refactoring')
  })

  it('names the state in words next to its colour', () => {
    seedStatuses()
    // The state's word is on the second line, which "Detailed rows" draws.
    useSidebarViewStore.setState({ detailedRows: { pinned: true, projects: true, chats: true } })
    render(<Sidebar />)

    const labels = qa('sidebar-row-state').map((el) => el.textContent)
    expect(labels).toContain('Working')
    expect(labels).toContain('Error')
    expect(labels).toContain('Input')
  })
})

describe('an active chip stays to close its list', () => {
  /*
   * Opening the only completed session marks it visited, which reads as idle, so the completed chip
   * had nothing to count and disappeared while its list stayed open. The list was empty and the one
   * control that could close it had just gone, leaving no way back to the sections.
   */
  it('keeps a zero-count chip for the state whose list is open', () => {
    resetStores()
    useSidebarFilterStore.setState({ activeState: 'completed' })
    render(<Sidebar />)

    const chips = screen.getByRole('group', { name: 'Show sessions by state' })
    const chip = within(chips).getByRole('button', {
      name: /Show sessions: Finished while you were away, 0/,
    })

    expect(chip).toBeInTheDocument()
    expect(chip).toHaveAttribute('aria-pressed', 'true')

    expect(screen.getByText('No sessions match')).toBeInTheDocument()

    fireEvent.click(chip)
    expect(useSidebarFilterStore.getState().activeState).toBeNull()
    expect(screen.getByRole('region', { name: 'Projects' })).toBeInTheDocument()
  })
})
