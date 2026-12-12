import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionDetail, SessionSummary } from '@shared/types/session'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import { useLayoutEffect } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useSessionStore } from '@/features/sessions/state'
import { SessionListItem } from '../SessionListItem'

const mockApi = vi.hoisted(() => ({
  getSessionDetail: vi.fn(),
  getSessionWorkspace: vi.fn(),
  querySessionControl: vi.fn(async () => ({ outcome: { kind: 'queue', items: [] } })),
  getSessionMcpEnabled: vi.fn(async () => true),
  listExtensionContributions: vi.fn(async () => ({ contributions: [] })),
  listSessionCatalogPage: vi.fn(async () => ({ sessions: [] })),
  listPinnedSessions: vi.fn(async () => []),
  listSessionsByIds: vi.fn(async () => []),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(mockApi),
}))

/*
 * The chat flashed an empty transcript, "Loading session draft…" and "Select model" for a frame
 * on a Session's first open: its detail was read only once the click made it active. Resting on
 * the row now reads it ahead.
 */

const SHOWN = SessionId('row-shown')
const MODEL = SupportedModelId('openai/gpt-5')

function detail(id: SessionId) {
  return fromPartial<SessionDetail>({
    id,
    title: String(id),
    projectPath: '/repo',
    createdAt: 1,
    updatedAt: 2,
    executionModel: MODEL,
    messages: [],
  })
}

function rowSession(id: SessionId) {
  const session: SessionSummary = {
    id,
    title: `Row ${String(id)}`,
    projectPath: '/repo',
    createdAt: 1,
    updatedAt: 2,
  }
  return session
}

/** Every text the chat painted, one entry per commit. */
const painted: string[] = []

/** What the chat view shows for the open Session, as `useChatPanelSections` derives it. */
function ChatProbe() {
  const activeSessionId = useChatStore((state) => state.activeSessionId)
  const activeSession = useChatStore((state) => state.activeSession)
  const sessionDetailPending = activeSessionId !== null && activeSession === null
  const text = `${sessionDetailPending ? 'Loading session draft…' : 'Draft ready'} ${
    activeSession?.executionModel ?? 'Select model'
  }`
  useLayoutEffect(() => {
    painted.push(text)
  })
  return <output>{text}</output>
}

function renderRow(id: SessionId) {
  const select = (target: SessionId) => useChatStore.getState().setActiveSession(target)
  return render(
    <>
      <ul>
        <SessionListItem
          session={rowSession(id)}
          actions={{
            select,
            delete: vi.fn(),
            archive: vi.fn(),
            clone: vi.fn(),
            markUnread: vi.fn(),
            togglePin: vi.fn(),
            popOut: vi.fn(),
          }}
        />
      </ul>
      <ChatProbe />
    </>,
  )
}

function rowOf(id: SessionId) {
  const row = document.querySelector(`[data-session-id="${String(id)}"]`)
  if (!(row instanceof HTMLElement)) throw new Error(`No row for ${String(id)}`)
  return row
}

describe('SessionListItem prefetch', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    painted.length = 0
    mockApi.getSessionDetail.mockImplementation(async (id: SessionId) => detail(id))
    mockApi.getSessionWorkspace.mockResolvedValue(null)
    useChatStore.setState({
      sessions: [],
      sessionById: new Map([[SHOWN, detail(SHOWN)]]),
      missingSessionIds: new Set(),
      draftSession: null,
      activeSessionId: SHOWN,
      activeSession: detail(SHOWN),
      error: null,
    })
    useSessionStore.setState({ activeWorkspace: null, activeSessionTree: null, draftBranch: null })
  })

  it('paints no loading placeholder when a hovered row is clicked', async () => {
    const target = SessionId('row-hovered')
    renderRow(target)
    fireEvent.pointerEnter(rowOf(target))
    await waitFor(() => expect(useChatStore.getState().sessionById.has(target)).toBe(true))
    expect(useChatStore.getState().activeSessionId).toBe(SHOWN)
    painted.length = 0
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: `Row ${String(target)}` }))
      await Promise.resolve()
    })

    expect(painted.length).toBeGreaterThan(0)
    expect(painted.filter((text) => /Loading session draft…|Select model/u.test(text))).toEqual([])
    expect(screen.getByRole('status')).toHaveTextContent(`Draft ready ${MODEL}`)
  })

  it('reads nothing when the pointer only passes over the row', async () => {
    const target = SessionId('row-passed')
    renderRow(target)

    fireEvent.pointerEnter(rowOf(target))
    fireEvent.pointerLeave(rowOf(target))
    await new Promise((resolve) => setTimeout(resolve, 150))

    expect(mockApi.getSessionDetail).not.toHaveBeenCalled()
  })

  it('reads the Session ahead once keyboard focus rests on the row', async () => {
    const target = SessionId('row-focused')
    renderRow(target)

    act(() => screen.getByRole('button', { name: `Row ${String(target)}` }).focus())

    await waitFor(() => expect(mockApi.getSessionDetail).toHaveBeenCalledWith(target))
    expect(useChatStore.getState().activeSessionId).toBe(SHOWN)
  })

  /* Arrowing or tabbing through a list moves focus row by row; each row must not read ahead. */
  it('reads nothing when keyboard focus only passes through the row', async () => {
    const target = SessionId('row-tabbed-past')
    renderRow(target)
    const button = screen.getByRole('button', { name: `Row ${String(target)}` })

    act(() => button.focus())
    act(() => button.blur())
    await new Promise((resolve) => setTimeout(resolve, 150))

    expect(mockApi.getSessionDetail).not.toHaveBeenCalled()
  })
})
