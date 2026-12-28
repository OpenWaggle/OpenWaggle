import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useProviderStore } from '@/features/providers/state'
import { useSessionStatusStore, useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { useUIStore } from '@/shell/ui-store'
import { renderWithQueryClient as render } from '@/test-utils/query-test-utils'
import { usePinnedSessionsStore } from '../../state/pinned-sessions-store'
import { useSidebarFilterStore } from '../../state/sidebar-filter-store'
import { DEFAULT_DETAILED_ROWS, DEFAULT_ROW_DENSITY } from '../../state/sidebar-view-fields'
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

/** Statuses spread across two projects, so each heading has its own roll-up. */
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
    rowDensity: DEFAULT_ROW_DENSITY,
    detailedRows: DEFAULT_DETAILED_ROWS,
  })
}

/**
 * QA hooks are `data-qa`, shared with the prototype-diff harness, so a selector proven in one
 * place works in the other. Testing Library's default attribute is left alone because other
 * suites rely on `data-testid` from their mocks.
 */
const qa = (name: string) => [...document.querySelectorAll(`[data-qa="${name}"]`)]

describe('Sidebar project pips', () => {
  beforeEach(() => {
    resetStores()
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
   * Muted Done pips let a collapsed project surface finished sessions without reading as attention
   * (added in ADR 0093's 2026-12-22 amendment and kept alongside the restored State strip).
   */
  it('counts an unread Done session in a muted pip, and drops it once visited', () => {
    useSessionStatusStore.setState({
      statuses: new Map([[IDLE_ID, 'completed']]),
      completedAt: new Map([[IDLE_ID, 5]]),
      lastVisitedAt: new Map(),
      phases: new Map(),
    })
    const { unmount } = render(<Sidebar />)

    const [done] = qa('sidebar-pip')
    expect(qa('sidebar-pip')).toHaveLength(1)
    expect(done?.getAttribute('aria-label')).toBe('Finished while you were away: 1')
    expect(done?.className).toContain('border-border-light')
    unmount()

    useSessionStatusStore.setState({ lastVisitedAt: new Map([[IDLE_ID, 6]]) })
    render(<Sidebar />)
    expect(qa('sidebar-pip')).toHaveLength(0)
  })

  it('never counts a Worker the sidebar leaves to the Hive panel', () => {
    const queen = {
      ...session(IDLE_ID, 'Queen session', ALPHA, 20),
      lineage: { role: 'queen', directWorkerCount: 1, activeDirectWorkerCount: 0 },
    } satisfies SessionSummary
    const worker = {
      ...session(SessionId('session-worker'), 'Hidden worker', ALPHA, 60),
      lineage: {
        role: 'worker',
        parentSessionId: IDLE_ID,
        parentTitle: 'Queen session',
        hiveRootSessionId: IDLE_ID,
        directWorkerCount: 0,
        activeDirectWorkerCount: 0,
      },
    } satisfies SessionSummary
    useChatStore.setState({ sessions: [queen, worker] })
    useSessionStore.setState({ sessions: [queen, worker] })
    useSessionStatusStore.setState({
      statuses: new Map([[worker.id, 'completed']]),
      completedAt: new Map([[worker.id, 5]]),
      lastVisitedAt: new Map(),
      phases: new Map(),
    })
    render(<Sidebar />)

    expect(qa('sidebar-pip')).toHaveLength(0)
    expect(qa('sidebar-chip')).toHaveLength(0)
    expect(qa('sidebar-project-count').map((el) => el.textContent)).toContain('1')
  })

  it('shows State strip chips only for non-idle listed sessions, and hides the strip when idle', () => {
    const { unmount } = render(<Sidebar />)
    expect(qa('sidebar-state-strip')).toHaveLength(0)
    unmount()

    seedStatuses()
    render(<Sidebar />)

    expect(qa('sidebar-state-strip')).toHaveLength(1)
    expect(screen.getByRole('group', { name: 'Show sessions by state' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Show sessions: Needs your input, 1' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Show sessions: Run failed, 2' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Show sessions: Working, 1' })).toBeVisible()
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
    useSidebarViewStore.setState({
      rowDensity: { pinned: 'card', projects: 'card', chats: 'card' },
      detailedRows: { pinned: true, projects: true, chats: true },
    })
    render(<Sidebar />)

    const labels = qa('sidebar-row-state').map((el) => el.textContent ?? '')
    expect(labels.some((text) => text.includes('Refactoring'))).toBe(true)
    expect(labels.some((text) => text.includes('Error'))).toBe(true)
    expect(labels.some((text) => text.includes('Needs you'))).toBe(true)
  })
})
