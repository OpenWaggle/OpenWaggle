import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { act, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest'
import { isSessionSummaryPanelShown, useSessionSummaryUIStore } from '@/features/session-summary'
import { registerRightPanelController } from '@/shared/lib/right-panel-surfaces'
import { setWindowSize } from '@/test-utils/fake-panel-layout'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { PopOutHeader } from '../PopOutHeader'

const SESSION = SessionId('popped-out')

interface TitledSession {
  readonly id: string
  readonly title: string
  readonly projectPath: string | null
}

interface HeaderTestState {
  activeSession: TitledSession | null
  sessions: SessionSummary[]
  readonly listeners: Set<() => void>
  readonly returnPoppedOutSession: Mock<(sessionId: string, search: string) => Promise<void>>
  readonly updateSessionTitle: Mock<(sessionId: string, title: string) => Promise<void>>
}

const state: HeaderTestState = vi.hoisted(() => ({
  activeSession: null,
  sessions: [],
  listeners: new Set<() => void>(),
  returnPoppedOutSession: vi.fn<(sessionId: string, search: string) => Promise<void>>(),
  updateSessionTitle: vi.fn<(sessionId: string, title: string) => Promise<void>>(),
}))
vi.mock('@/features/chat/hooks', async () => {
  const { useSyncExternalStore } = await import('react')
  const subscribe = (listener: () => void) => {
    state.listeners.add(listener)
    return () => state.listeners.delete(listener)
  }
  return {
    useChat: () => ({ activeSession: useSyncExternalStore(subscribe, () => state.activeSession) }),
  }
})
vi.mock('@/features/sessions/hooks', () => ({
  useSessions: () => ({ sessions: state.sessions, archivedSessions: [], activeSessionTree: null }),
}))
vi.mock('@/features/git/hooks', () => ({ useGit: () => ({ status: { branch: 'feature/pop' } }) }))
vi.mock('@/features/session-pop-out/lib', () => ({
  returnPoppedOutSession: state.returnPoppedOutSession,
}))
vi.mock('@/shared/lib/ipc', () => ({ api: { updateSessionTitle: state.updateSessionTitle } }))

function catalogSession(overrides: Partial<SessionSummary> = {}) {
  const session: SessionSummary = {
    id: SESSION,
    title: 'From the catalog',
    projectPath: '/repo/openwaggle',
    messageCount: 2,
    createdAt: 1,
    updatedAt: 2,
    ...overrides,
  }
  return session
}

function showSession(title = 'Pop-out session') {
  act(() => {
    state.activeSession = { id: SESSION, title, projectPath: '/repo/openwaggle' }
    for (const listener of state.listeners) listener()
  })
}

/** The interface scale sets the root font size (`appearance-preferences-runtime`). */
function setInterfaceScale(percent: number) {
  act(() => {
    document.documentElement.style.fontSize = percent === 100 ? '' : `${String(percent)}%`
  })
}

function renderHeader(path = `/sessions/${SESSION}`) {
  return renderInMemoryRouter(<PopOutHeader sessionId={SESSION} />, path)
}

beforeEach(() => {
  document.title = 'OpenWaggle'
  state.activeSession = null
  state.sessions = [catalogSession()]
  state.returnPoppedOutSession.mockReset().mockResolvedValue(undefined)
  state.updateSessionTitle.mockReset().mockResolvedValue(undefined)
  useSessionSummaryUIStore.setState({ panels: {} })
  setWindowSize(420, 600)
})

afterEach(() => {
  setInterfaceScale(100)
  setWindowSize(1024, 768)
})

describe('PopOutHeader', () => {
  // The window's title is the Session's, and follows a rename.
  it('titles the window with the Session title and follows a rename', async () => {
    await renderHeader('/')
    expect(document.title).toBe('From the catalog')
    showSession('Renamed')
    expect(document.title).toBe('Renamed')
    expect(screen.getByRole('button', { name: 'Renamed' })).toBeTruthy()
  })

  it('returns the Session where the pop-out shows it', async () => {
    await renderHeader(`/sessions/${SESSION}?branch=b&node=n`)
    fireEvent.click(screen.getByRole('button', { name: 'Return to app' }))
    expect(state.returnPoppedOutSession).toHaveBeenCalledExactlyOnceWith(
      SESSION,
      '?branch=b&node=n',
    )
  })
})

describe('PopOutHeader at each size (decisions 10, 11 and 15)', () => {
  const place = () => ({
    branch: screen.queryByText('/ feature/pop'),
    project: screen.queryByText('openwaggle'),
  })

  it('shows only the title and Return to app at 420 × 400 and 420 × 600', async () => {
    for (const height of [400, 600]) {
      setWindowSize(420, height)
      const view = await renderHeader()
      showSession()
      expect(screen.getByRole('button', { name: 'Pop-out session' })).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Return to app' })).toBeTruthy()
      expect(place()).toEqual({ branch: null, project: null })
      expect(screen.queryByRole('button', { name: /Session Summary/u })).toBeNull()
      view.unmount()
    }
  })

  // At 320px the title showed one word beside the labelled button.
  it('makes Return to app its icon alone below 20rem, still named and with a tooltip', async () => {
    setWindowSize(319, 568)
    await renderHeader()
    showSession()
    const iconOnly = screen.getByRole('button', { name: 'Return to app' })
    expect(iconOnly).toHaveAttribute('title', 'Return to app')
    expect(iconOnly.textContent).toBe('')
    act(() => setWindowSize(320, 568))
    expect(screen.getByRole('button', { name: 'Return to app' }).textContent).toBe('Return to app')
  })

  // The default 420px pop-out at 110% and 125% showed the icon alone, though the words fit beside a
  // truncated title, and they are what a new user looks for.
  it.each([100, 110, 125])(
    'keeps the words of Return to app at the default 420px, at an interface scale of %i',
    async (scale) => {
      setInterfaceScale(scale)
      setWindowSize(420, 600)
      await renderHeader()
      showSession()

      expect(screen.getByRole('button', { name: 'Return to app' }).textContent).toBe(
        'Return to app',
      )
    },
  )

  it('adds the branch and project from 560px, and drops them when narrowed again', async () => {
    setWindowSize(560, 600)
    await renderHeader()
    showSession()
    expect(place().branch).toBeTruthy()
    expect(place().project).toBeTruthy()
    act(() => setWindowSize(559, 600))
    expect(place()).toEqual({ branch: null, project: null })
  })

  it('adds the Session Summary toggle where the Summary docks, from 752px', async () => {
    setWindowSize(752, 600)
    await renderHeader()
    showSession()
    expect(screen.queryByRole('button', { name: /Session Summary/u })).toBeNull()
    act(() => {
      useSessionSummaryUIStore
        .getState()
        .syncPanel(String(SESSION), { available: true, autoHidden: false, rightSidebarOpen: false })
    })
    const visible = () => {
      const panel = useSessionSummaryUIStore.getState().panels[String(SESSION)]
      return isSessionSummaryPanelShown(String(SESSION), panel)
    }
    const before = visible()
    fireEvent.click(screen.getByRole('button', { name: /Session Summary/u }))
    expect(visible()).toBe(!before)

    // Narrower, where the Summary would float over the chat (the toggle showed at 420px).
    act(() => {
      useSessionSummaryUIStore
        .getState()
        .syncPanel(String(SESSION), { available: true, autoHidden: true, rightSidebarOpen: false })
    })
    expect(screen.queryByRole('button', { name: /Session Summary/u })).toBeNull()
  })

  // The toggle read the store alone, which follows the stored choice a frame late, so it showed
  // open for a frame when the Session came back with its Summary closed.
  it('shows the Summary closed when it was closed in the other window since', async () => {
    // An earlier toggle here stored a choice; this starts from none, the Summary open.
    localStorage.clear()
    setWindowSize(1200, 800)
    useSessionSummaryUIStore
      .getState()
      .syncPanel(String(SESSION), { available: true, autoHidden: false, rightSidebarOpen: false })
    localStorage.setItem(`openwaggle:session-summary:${String(SESSION)}:panel`, 'false')

    await renderHeader()
    showSession()

    expect(screen.getByRole('button', { name: 'Open Session Summary' })).toBeTruthy()
    localStorage.clear()
  })

  it('shows everything at 1200px', async () => {
    setWindowSize(1200, 800)
    await renderHeader()
    showSession()
    act(() => {
      useSessionSummaryUIStore
        .getState()
        .syncPanel(String(SESSION), { available: true, autoHidden: false, rightSidebarOpen: false })
    })
    expect(place().branch).toBeTruthy()
    expect(place().project).toBeTruthy()
    expect(screen.getByRole('button', { name: /Session Summary/u })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Return to app' })).toBeTruthy()
  })

  it('needs more room for the branch and project at the highest interface scale, 125%', async () => {
    setInterfaceScale(125)
    setWindowSize(560, 600)
    await renderHeader()
    showSession()
    expect(place()).toEqual({ branch: null, project: null })
    act(() => setWindowSize(700, 600))
    expect(place().branch).toBeTruthy()
    // At 420 × 400 the title and Return to app are still there.
    act(() => setWindowSize(420, 400))
    expect(screen.getByRole('button', { name: 'Return to app' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Pop-out session' })).toBeTruthy()
  })
})

describe('a Hive Session in the pop-out (decision 15)', () => {
  afterEach(() => vi.restoreAllMocks())

  it('keeps a Worker’s Hive line', async () => {
    state.sessions = [
      catalogSession({
        lineage: {
          role: 'worker',
          parentSessionId: SessionId('queen'),
          agentDefinitionName: 'reviewer',
          directWorkerCount: 0,
          activeDirectWorkerCount: 0,
        },
      }),
    ]
    await renderHeader()
    expect(screen.getByText('Worker')).toBeTruthy()
    expect(screen.getByText('reviewer')).toBeTruthy()
  })

  it('returns a Queen with the Hive panel open from her Running Workers', async () => {
    state.sessions = [
      catalogSession({
        lineage: {
          role: 'queen',
          runningWorkerCount: 2,
          directWorkerCount: 2,
          activeDirectWorkerCount: 2,
        },
      }),
    ]
    const showSurface = vi.fn()
    const unregister = registerRightPanelController({
      toggleSurface: vi.fn(),
      showSurface,
      togglePanel: vi.fn(),
      closePanel: vi.fn(),
    })
    await renderHeader()
    fireEvent.click(screen.getByRole('button', { name: /open Hive panel/u }))
    expect(showSurface).toHaveBeenCalledExactlyOnceWith('hive')
    unregister()
  })
})
