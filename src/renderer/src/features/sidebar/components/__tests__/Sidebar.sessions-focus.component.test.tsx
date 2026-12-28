import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { createRendererQueryClient } from '@/queries/query-client'
import { useUIStore } from '@/shell/ui-store'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { usePinnedSessionsStore } from '../../state/pinned-sessions-store'
import { useSidebarFilterStore } from '../../state/sidebar-filter-store'
import { useSidebarViewStore } from '../../state/sidebar-view-store'
import { Sidebar } from '../Sidebar'

const PROJECT = '/repo/openwaggle'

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
  listPinnedSessions: vi.fn(async () => []),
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

  it('leaves focus alone when it was not in the row', async () => {
    ipc.archiveSession.mockReturnValue(new Promise(() => undefined))
    await renderSidebar()
    title('First')?.focus()

    fireEvent.click(screen.getByRole('button', { name: 'Archive session Second' }))

    expect(title('Second')).toBeNull()
    expect(document.activeElement).toBe(title('First'))
  })
})
