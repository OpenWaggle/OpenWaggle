import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useProviderStore } from '@/features/providers/state'
import { useSessionStatusStore, useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { createRendererQueryClient } from '@/queries/query-client'
import { useUIStore } from '@/shell/ui-store'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { QueryClientProvider } from '@tanstack/react-query'
import { usePinnedSessionsStore } from '../../state/pinned-sessions-store'
import { useSidebarFilterStore } from '../../state/sidebar-filter-store'
import { useSidebarViewStore } from '../../state/sidebar-view-store'

const ipc = vi.hoisted(() => ({
  getGitStatus: vi.fn(),
  listPinnedSessions: vi.fn(async () => []),
  querySessionControl: vi.fn(async () => ({
    contractVersion: 2,
    requestId: 'interrupted-count',
    outcome: { operation: 'list', sessions: [], totalCount: 0 },
  })),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(ipc),
}))

import { Sidebar } from '../Sidebar'

const PROJECT = '/repo/openwaggle'
const PROJECT_SESSION = {
  id: SessionId('project-session'),
  title: 'Fix provider scoping',
  projectPath: PROJECT,
  createdAt: 1,
  updatedAt: 2,
} satisfies SessionSummary
const CHAT = {
  id: SessionId('chat-1'),
  title: 'Gift ideas for dad',
  projectPath: null,
  chatFolderPath: '/home/.openwaggle/chats/2026-11-12-gift-ideas-for-dad-chat0001',
  createdAt: 3,
  updatedAt: 4,
} satisfies SessionSummary

/** A Chat with a Worker that shares its Chat folder and waits for the Chat to review it. */
const QUEEN_CHAT = {
  ...CHAT,
  lineage: { role: 'queen', directWorkerCount: 1, activeDirectWorkerCount: 0 },
} satisfies SessionSummary
const CHAT_WORKER = {
  id: SessionId('chat-worker'),
  title: 'Compare flight prices',
  projectPath: null,
  chatFolderPath: CHAT.chatFolderPath,
  createdAt: 5,
  updatedAt: 6,
  lineage: {
    role: 'worker',
    parentSessionId: CHAT.id,
    parentTitle: CHAT.title,
    hiveRootSessionId: CHAT.id,
    directWorkerCount: 0,
    activeDirectWorkerCount: 0,
    delegationState: 'ready_for_review',
  },
} satisfies SessionSummary

function resetStores(sessions: readonly SessionSummary[]) {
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
  useProviderStore.setState({
    ...useProviderStore.getInitialState(),
    baseProviderModels: [],
    providerModels: [],
  })
  useChatStore.setState({
    sessions: [...sessions],
    sessionById: new Map(),
    missingSessionIds: new Set(),
    draftSession: null,
    activeSessionId: null,
    activeSession: null,
    error: null,
  })
  useSessionStore.setState({
    ...useSessionStore.getInitialState(),
    sessions: [...sessions],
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
  useSidebarFilterStore.setState({ activeState: null, query: '' })
  useSidebarViewStore.setState({ sessionSortMode: 'recent', projectExpandedByPath: {} })
}

async function renderSidebar() {
  await renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <Sidebar />
    </QueryClientProvider>,
  )
}

const chatsSection = () => screen.getByRole('region', { name: 'Chats' })

describe('Sidebar Chats (ADR 0075)', () => {
  beforeEach(() => resetStores([PROJECT_SESSION, CHAT]))

  it('lists Chats under Chats, above Projects', async () => {
    await renderSidebar()

    const heads = [...document.querySelectorAll('[data-qa="sidebar-section-head"]')]
    expect(heads.map((head) => head.firstElementChild?.textContent)).toEqual(['Chats', 'Projects'])
    expect(within(chatsSection()).getByText('Gift ideas for dad')).toBeInTheDocument()
    expect(within(chatsSection()).queryByText('Fix provider scoping')).toBeNull()
  })

  it('opens an empty Chat from New chat, with no project', async () => {
    await renderSidebar()

    await userEvent.click(screen.getByRole('button', { name: 'New chat' }))

    expect(useChatStore.getState().draftSession).toEqual(
      expect.objectContaining({ projectPath: null }),
    )
    expect(within(chatsSection()).getByRole('button', { name: 'Draft chat' })).toBeInTheDocument()
  })

  it('says when there are no Chats', async () => {
    resetStores([PROJECT_SESSION])
    await renderSidebar()
    expect(within(chatsSection()).getByText('No chats yet')).toBeInTheDocument()
  })

  it('says when no Chat matches the search', async () => {
    useSidebarFilterStore.setState({ query: 'provider' })
    await renderSidebar()
    expect(within(chatsSection()).getByText('No chats match')).toBeInTheDocument()
  })

  it("shows a Chat's Workers with their Chat, as a project shows a Queen's", async () => {
    resetStores([PROJECT_SESSION, QUEEN_CHAT, CHAT_WORKER])
    await renderSidebar()

    const chats = chatsSection()
    expect(within(chats).queryByText('Compare flight prices')).toBeNull()
    expect(within(chats).getByText('Gift ideas for dad')).toBeInTheDocument()
    expect(chats.querySelector('[data-qa="sidebar-row-worker-waiting"]')?.textContent).toBe(
      '1 waiting for Gift ideas for dad',
    )
  })

  it('keeps the Chat highlighted while one of its Workers is open', async () => {
    resetStores([PROJECT_SESSION, QUEEN_CHAT, CHAT_WORKER])
    useChatStore.setState({ activeSessionId: CHAT_WORKER.id })
    await renderSidebar()

    const home = chatsSection().querySelector('[data-qa="sidebar-session-row-hive-home"]')
    expect(home?.textContent).toContain('Gift ideas for dad')
  })

  it('names the Chat that spawned a Worker a search lists', async () => {
    resetStores([PROJECT_SESSION, QUEEN_CHAT, CHAT_WORKER])
    useSidebarFilterStore.setState({ query: 'flight' })
    await renderSidebar()

    expect(within(chatsSection()).getByText('Spawned by Gift ideas for dad')).toBeInTheDocument()
  })

  it('offers rename, pin and the session link on a Chat, but not clone, which needs a project', async () => {
    await renderSidebar()

    await userEvent.click(
      within(chatsSection()).getByRole('button', {
        name: 'Open session actions for Gift ideas for dad',
      }),
    )

    for (const item of ['Rename session', 'Pin session', 'Copy session link']) {
      expect(screen.getByText(item)).toBeInTheDocument()
    }
    expect(screen.queryByText('Clone to new session')).toBeNull()
  })
})
