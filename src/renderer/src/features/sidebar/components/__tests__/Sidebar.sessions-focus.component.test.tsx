import { SessionBranchId, SessionId, SupportedModelId } from '@shared/types/brand'
import type { PinnedSession, SessionBranch, SessionSummary } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useSessionRemovalStore, useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { createRendererQueryClient } from '@/queries/query-client'
import { useUIStore } from '@/shell/ui-store'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { usePinnedSessionsStore } from '../../state/pinned-sessions-store'
import { useSidebarFilterStore } from '../../state/sidebar-filter-store'
import { useSidebarViewStore } from '../../state/sidebar-view-store'
import { Sidebar } from '../Sidebar'

const PROJECT = '/repo/openwaggle'

/** A main branch and another, so the Session shows its branch rows. */
function branchesOf(id: string) {
  return ['main', 'fix'].map((name) =>
    fromPartial<SessionBranch>({
      id: SessionBranchId(`${id}:${name}`),
      sessionId: SessionId(id),
      name,
      isMain: name === 'main',
      createdAt: 1,
      updatedAt: 1,
    }),
  )
}

function session(id: string, title: string, updatedAt: number) {
  const made: SessionSummary = {
    id: SessionId(id),
    title,
    projectPath: PROJECT,
    createdAt: updatedAt,
    updatedAt,
  }
  return made
}

const SESSIONS = [session('a', 'First', 3), session('b', 'Second', 2), session('c', 'Third', 1)]

const ipc = vi.hoisted(() => ({
  archiveSession: vi.fn<() => Promise<void>>(),
  listSessionCatalogPage: vi.fn(),
  getSessionCatalogSessions: vi.fn(),
  listPinnedSessions: vi.fn<() => Promise<PinnedSession[]>>(),
  getGitStatus: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(ipc),
}))

async function renderSidebar() {
  await renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <Sidebar />
    </QueryClientProvider>,
  )
}

const title = (name: string) => screen.queryByRole('button', { name })

/** Archives a Session with its row's Archive button, which holds the focus. */
function archive(name: string) {
  const button = screen.getByRole('button', { name: `Archive session ${name}` })
  button.focus()
  fireEvent.click(button)
}

beforeEach(() => {
  vi.clearAllMocks()
  ipc.listPinnedSessions.mockResolvedValue([])
  useSessionRemovalStore.setState({ removals: new Map(), archives: new Map(), restores: new Map() })
  ipc.listSessionCatalogPage.mockImplementation(async (archived: boolean) => ({
    sessions: archived ? [] : SESSIONS,
  }))
  ipc.getSessionCatalogSessions.mockResolvedValue(SESSIONS)
  usePreferencesStore.setState({
    ...usePreferencesStore.getInitialState(),
    settings: {
      ...DEFAULT_SETTINGS,
      projectPath: PROJECT,
      selectedModel: SupportedModelId('openai/gpt-5'),
      recentProjects: [PROJECT],
    },
    isLoaded: true,
  })
  useChatStore.setState({ ...useChatStore.getInitialState(), sessions: SESSIONS })
  useSessionStore.setState({ ...useSessionStore.getInitialState(), sessions: SESSIONS })
  useUIStore.setState({ ...useUIStore.getInitialState(), sidebarOpen: true })
  usePinnedSessionsStore.setState({ pins: [], sortMode: 'manual' })
  useSidebarFilterStore.setState({ query: '' })
  useSidebarViewStore.setState({ sessionSortMode: 'recent', projectExpandedByPath: {} })
})

describe('focus when an archived Session leaves the sidebar at the click', () => {
  it('moves to the next Session’s title, and stays there when the Host refuses', async () => {
    const answer = Promise.withResolvers<void>()
    ipc.archiveSession.mockReturnValue(answer.promise)
    await renderSidebar()

    archive('Second')

    expect(title('Second')).toBeNull()
    expect(document.activeElement).toBe(title('Third'))
    await act(async () => answer.reject(new Error('Session is busy.')))
    await waitFor(() => expect(title('Second')).toBeInTheDocument())
    expect(document.activeElement).toBe(title('Third'))
  })

  it('moves to the next Session when its main branch’s menu archived it', async () => {
    ipc.archiveSession.mockReturnValue(new Promise(() => undefined))
    const sessions = SESSIONS.map((entry) =>
      entry.title === 'Second' ? { ...entry, branches: branchesOf('b') } : entry,
    )
    ipc.listSessionCatalogPage.mockImplementation(async (archived: boolean) => ({
      sessions: archived ? [] : sessions,
    }))
    useChatStore.setState({ sessions })
    useSessionStore.setState({ sessions })
    await renderSidebar()

    const menu = await screen.findByRole('button', { name: 'Open branch actions for main' })
    menu.focus()
    fireEvent.click(menu)
    const item = screen.getByRole('button', { name: 'Archive session' })
    item.focus()
    fireEvent.click(item)

    expect(title('Second')).toBeNull()
    expect(document.activeElement).toBe(title('Third'))
  })

  it('moves to the next pinned Session in the Pinned section', async () => {
    ipc.archiveSession.mockReturnValue(new Promise(() => undefined))
    const pins = SESSIONS.slice(0, 2).map((entry, index) =>
      fromPartial<PinnedSession>({
        sessionId: entry.id,
        sortKey: `a${String(index)}`,
        pinnedAt: 1,
      }),
    )
    ipc.listPinnedSessions.mockResolvedValue(pins)
    usePinnedSessionsStore.setState({ pins, hostPins: pins, pinsLoaded: true })
    await renderSidebar()

    archive('First')

    expect(title('First')).toBeNull()
    expect(document.activeElement).toBe(title('Second'))
  })

  it('leaves focus alone when it was not in the row', async () => {
    ipc.archiveSession.mockReturnValue(new Promise(() => undefined))
    await renderSidebar()
    title('First')?.focus()

    fireEvent.click(screen.getByRole('button', { name: 'Archive session Second' }))

    expect(title('Second')).toBeNull()
    expect(document.activeElement).toBe(title('First'))
  })
})
