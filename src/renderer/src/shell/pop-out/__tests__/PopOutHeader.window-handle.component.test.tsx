import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { act, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest'
import { useSessionSummaryUIStore } from '@/features/session-summary'
import { setWindowSize } from '@/test-utils/fake-panel-layout'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { PopOutHeader } from '../PopOutHeader'

const SESSION = SessionId('popped-out')
const TITLE = 'Old title'

interface HeaderTestState {
  sessions: SessionSummary[]
  readonly updateSessionTitle: Mock<(sessionId: string, title: string) => Promise<void>>
}

const state: HeaderTestState = vi.hoisted(() => ({
  sessions: [],
  updateSessionTitle: vi.fn<(sessionId: string, title: string) => Promise<void>>(),
}))
vi.mock('@/features/chat/hooks', () => ({
  useChat: () => ({
    activeSession: { id: SESSION, title: TITLE, projectPath: '/repo/openwaggle' },
  }),
}))
vi.mock('@/features/sessions/hooks', () => ({
  useSessions: () => ({ sessions: state.sessions, archivedSessions: [], activeSessionTree: null }),
}))
vi.mock('@/features/git/hooks', () => ({ useGit: () => ({ status: { branch: 'feature/pop' } }) }))
vi.mock('@/features/session-pop-out/lib', () => ({ returnPoppedOutSession: vi.fn() }))
vi.mock('@/shared/lib/ipc', () => ({ api: { updateSessionTitle: state.updateSessionTitle } }))

/** A Queen with Running Workers, so the header has its Hive line. */
function queenSession() {
  const session: SessionSummary = {
    id: SESSION,
    title: TITLE,
    projectPath: '/repo/openwaggle',
    messageCount: 2,
    createdAt: 1,
    updatedAt: 2,
    lineage: {
      role: 'queen',
      agentDefinitionName: 'lead',
      runningWorkerCount: 3,
      directWorkerCount: 3,
      activeDirectWorkerCount: 3,
    },
  }
  return session
}

function header() {
  const element = document.querySelector('[data-pop-out-header]')
  if (!element) throw new Error('no pop-out header')
  return element
}

function titleButton() {
  return screen.getByRole('button', { name: TITLE })
}

beforeEach(() => {
  state.sessions = [queenSession()]
  state.updateSessionTitle.mockReset().mockResolvedValue(undefined)
  useSessionSummaryUIStore.setState({ panels: {} })
})

afterEach(() => {
  setWindowSize(1024, 768)
})

describe('the pop-out header is its window handle', () => {
  // At 420px a truncated title filled nearly all the bar between the traffic lights and Return to
  // app, and kept out of the drag region, it left a few small places to drag the window by.
  it('drags the window from everything in it but its controls', async () => {
    setWindowSize(1200, 800)
    await renderInMemoryRouter(<PopOutHeader sessionId={SESSION} />, `/sessions/${SESSION}`)
    act(() => {
      useSessionSummaryUIStore
        .getState()
        .syncPanel(String(SESSION), { available: true, autoHidden: false, rightSidebarOpen: false })
    })

    expect(header()).toHaveClass('drag-region')
    for (const text of [TITLE, '/ feature/pop', 'openwaggle', 'Queen', 'lead']) {
      expect(screen.getByText(text).closest('.no-drag')).toBeNull()
    }
    const outOfDrag = [...header().querySelectorAll('.no-drag')].map(
      (element) => element.getAttribute('aria-label') ?? element.textContent,
    )
    expect(outOfDrag).toEqual([
      '3 Workers running, open Hive panel',
      expect.stringMatching(/Session Summary$/u),
      'Return to app',
    ])
  })

  it('takes no rename from a double-click on the title, which drags the window', async () => {
    setWindowSize(420, 600)
    await renderInMemoryRouter(<PopOutHeader sessionId={SESSION} />, `/sessions/${SESSION}`)

    fireEvent.doubleClick(titleButton())

    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('renames from the keyboard, its field out of the drag region while it edits', async () => {
    setWindowSize(420, 600)
    await renderInMemoryRouter(<PopOutHeader sessionId={SESSION} />, `/sessions/${SESSION}`)

    titleButton().focus()
    fireEvent.keyDown(titleButton(), { key: 'Enter' })
    const field = screen.getByRole('textbox')
    expect(field).toHaveClass('no-drag')
    fireEvent.change(field, { target: { value: 'New title' } })
    fireEvent.keyDown(field, { key: 'Enter' })

    expect(state.updateSessionTitle).toHaveBeenCalledExactlyOnceWith(SESSION, 'New title')
  })

  it('promises no double-click in the title hints', async () => {
    setWindowSize(420, 600)
    await renderInMemoryRouter(<PopOutHeader sessionId={SESSION} />, `/sessions/${SESSION}`)

    expect(titleButton()).toHaveAttribute('title', TITLE)
    expect(titleButton()).toHaveAttribute('aria-description', 'Press Enter to rename')
  })
})
