import { SessionId } from '@shared/types/brand'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { isSessionSummaryPanelShown, useSessionSummaryUIStore } from '@/features/session-summary'
import { registerRightPanelController } from '@/shared/lib/right-panel-surfaces'
import { setWindowSize } from '@/test-utils/fake-panel-layout'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { PopOutHeader } from '../PopOutHeader'
import {
  BRANCH,
  catalogSession,
  offerSummary,
  SESSION,
  showSession,
  startPopOutHeader,
} from './pop-out-header.test-harness'

const bridge = vi.hoisted(() => ({ api: {} }))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(bridge),
}))

let ipc: ReturnType<typeof startPopOutHeader>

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
  ipc = startPopOutHeader(bridge)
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
    await showSession('Pop-out session')
    act(() => useChatStore.getState().updateSessionTitle(SESSION, 'Renamed'))
    expect(document.title).toBe('Renamed')
    expect(screen.getByRole('button', { name: 'Renamed' })).toBeTruthy()
  })

  it('returns the Session where the pop-out shows it', async () => {
    await renderHeader(`/sessions/${SESSION}?branch=b&node=n`)
    fireEvent.click(screen.getByRole('button', { name: 'Return to app' }))
    await waitFor(() =>
      expect(ipc.returnSessionPopOut).toHaveBeenCalledExactlyOnceWith({
        sessionId: SESSION,
        search: '?branch=b&node=n',
      }),
    )
  })
})

describe('PopOutHeader at each size (decisions 10, 11 and 15)', () => {
  const place = () => ({
    branch: screen.queryByText(`/ ${BRANCH}`),
    project: screen.queryByText('openwaggle'),
  })

  it('shows only the title and Return to app at 420 × 400 and 420 × 600', async () => {
    for (const height of [400, 600]) {
      setWindowSize(420, height)
      const view = await renderHeader()
      await showSession()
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
    await showSession()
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
      await showSession()

      expect(screen.getByRole('button', { name: 'Return to app' }).textContent).toBe(
        'Return to app',
      )
    },
  )

  it('adds the branch and project from 560px, and drops them when narrowed again', async () => {
    setWindowSize(560, 600)
    await renderHeader()
    await showSession()
    expect(place().branch).toBeTruthy()
    expect(place().project).toBeTruthy()
    act(() => setWindowSize(559, 600))
    expect(place()).toEqual({ branch: null, project: null })
  })

  it('adds the Session Summary toggle where the Summary docks, from 752px', async () => {
    setWindowSize(752, 600)
    await renderHeader()
    await showSession()
    expect(screen.queryByRole('button', { name: /Session Summary/u })).toBeNull()
    offerSummary()
    const visible = () => {
      const panel = useSessionSummaryUIStore.getState().panels[String(SESSION)]
      return isSessionSummaryPanelShown(String(SESSION), panel)
    }
    const before = visible()
    fireEvent.click(screen.getByRole('button', { name: /Session Summary/u }))
    expect(visible()).toBe(!before)

    // Narrower, where the Summary would float over the chat (the toggle showed at 420px).
    offerSummary(true)
    expect(screen.queryByRole('button', { name: /Session Summary/u })).toBeNull()
  })

  // The toggle read the store alone, which follows the stored choice a frame late, so it showed
  // open for a frame when the Session came back with its Summary closed.
  it('shows the Summary closed when it was closed in the other window since', async () => {
    // An earlier toggle here stored a choice; this starts from none, the Summary open.
    localStorage.clear()
    setWindowSize(1200, 800)
    offerSummary()
    localStorage.setItem(`openwaggle:session-summary:${String(SESSION)}:panel`, 'false')

    await renderHeader()
    await showSession()

    expect(screen.getByRole('button', { name: 'Open Session Summary' })).toBeTruthy()
    localStorage.clear()
  })

  it('shows everything at 1200px', async () => {
    setWindowSize(1200, 800)
    await renderHeader()
    await showSession()
    offerSummary()
    expect(place().branch).toBeTruthy()
    expect(place().project).toBeTruthy()
    expect(screen.getByRole('button', { name: /Session Summary/u })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Return to app' })).toBeTruthy()
  })

  it('needs more room for the branch and project at the highest interface scale, 125%', async () => {
    setInterfaceScale(125)
    setWindowSize(560, 600)
    await renderHeader()
    await showSession()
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
  it('keeps a Worker’s Hive line', async () => {
    startPopOutHeader(bridge, [
      catalogSession({
        lineage: {
          role: 'worker',
          parentSessionId: SessionId('queen'),
          agentDefinitionName: 'reviewer',
          directWorkerCount: 0,
          activeDirectWorkerCount: 0,
        },
      }),
    ])
    await renderHeader()
    expect(screen.getByText('Worker')).toBeTruthy()
    expect(screen.getByText('reviewer')).toBeTruthy()
  })

  it('opens the Hive panel on a Queen’s Running Workers (issue 639)', async () => {
    startPopOutHeader(bridge, [
      catalogSession({
        lineage: {
          role: 'queen',
          runningWorkerCount: 2,
          directWorkerCount: 2,
          activeDirectWorkerCount: 2,
        },
      }),
    ])
    const showRunningWorkers = vi.fn()
    const unregister = registerRightPanelController({
      toggleSurface: vi.fn(),
      showSurface: vi.fn(),
      showRunningWorkers,
      togglePanel: vi.fn(),
      closePanel: vi.fn(),
    })
    await renderHeader()
    fireEvent.click(screen.getByRole('button', { name: /show them in the Hive panel/u }))
    expect(showRunningWorkers).toHaveBeenCalledOnce()
    unregister()
  })
})
