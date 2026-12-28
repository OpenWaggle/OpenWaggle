import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionDeletionResult } from '@shared/types/chat-folder'
import type { PinnedSession, SessionSummary } from '@shared/types/session'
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
import { DEFAULT_DETAILED_ROWS } from '../../state/sidebar-view-fields'
import { useSidebarViewStore } from '../../state/sidebar-view-store'

const ipc = vi.hoisted(() => ({
  getGitStatus: vi.fn(),
  getChatFolderContents: vi.fn(async () => ({
    path: '/home/.openwaggle/chats/2026-11-12-gift-ideas-for-dad-chat0001',
    fileCount: 3,
    fileCountCapped: false,
  })),
  deleteSession: vi.fn<() => Promise<SessionDeletionResult>>(async () => ({ keptChatFolders: [] })),
  listPinnedSessions: vi.fn<() => Promise<PinnedSession[]>>(async () => []),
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
  lineage: {
    role: 'queen',
    directWorkerCount: 1,
    activeDirectWorkerCount: 0,
    workerAttention: { needYouSessionIds: [], waitingSessionIds: [SessionId('chat-worker')] },
  },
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
  useChatStore.setState({ ...useChatStore.getInitialState(), sessions: [...sessions] })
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
  useSidebarFilterStore.setState({ query: '' })
  useSidebarViewStore.setState({
    sessionSortMode: 'recent',
    projectExpandedByPath: {},
    rowDensity: { pinned: 'oneline', projects: 'oneline', chats: 'oneline' },
    detailedRows: DEFAULT_DETAILED_ROWS,
  })
}

async function renderSidebar() {
  await renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <Sidebar />
    </QueryClientProvider>,
  )
}

const chatsSection = () => screen.getByRole('region', { name: 'Chats' })

async function chooseDeleteOnTheChat() {
  await userEvent.click(
    within(chatsSection()).getByRole('button', {
      name: 'Open session actions for Gift ideas for dad',
    }),
  )
  await userEvent.click(screen.getByText('Delete session'))
  return screen.findByRole('dialog', { name: 'Delete “Gift ideas for dad”?' })
}

describe('Sidebar Chats (ADR 0076)', () => {
  beforeEach(() => {
    resetStores([PROJECT_SESSION, CHAT])
    ipc.deleteSession.mockClear()
    ipc.getChatFolderContents.mockClear()
    ipc.listPinnedSessions.mockResolvedValue([])
  })

  // Projects comes first by default (ADR 0093, amending ADR 0076).
  it('lists Chats under Chats, below Projects', async () => {
    await renderSidebar()

    const heads = [...document.querySelectorAll('[data-qa="sidebar-section-head"]')]
    expect(heads.map((head) => head.querySelector('span')?.textContent)).toEqual([
      'Pages',
      'Projects',
      'Chats',
    ])
    expect(within(chatsSection()).getByText('Gift ideas for dad')).toBeInTheDocument()
    expect(within(chatsSection()).queryByText('Fix provider scoping')).toBeNull()
  })

  it('opens an empty Chat from New chat, with no project', async () => {
    await renderSidebar()

    // The action row. The Chats heading's "New chat" icon does the same (Sidebar.section-heads).
    const actionRows = document.querySelectorAll<HTMLElement>('[data-qa="sidebar-primary-action"]')
    const newChatRow = [...actionRows].find((row) => row.getAttribute('aria-label') === 'New chat')
    expect(newChatRow).toBeDefined()
    if (newChatRow !== undefined) await userEvent.click(newChatRow)

    expect(useChatStore.getState().draftSession).toEqual(
      expect.objectContaining({ projectPath: null }),
    )
    expect(within(chatsSection()).getByRole('button', { name: 'Draft chat' })).toBeInTheDocument()
  })

  // Decided in #577: while a Chat is open no project is open, so New session starts a Chat too,
  // also while the saved project still names the project the person left (`composerProjectPath`).
  it.each([null, PROJECT])(
    'opens an empty Chat from New session while a Chat is open, with the saved project %s',
    async (savedProjectPath) => {
      usePreferencesStore.setState((state) => ({
        settings: { ...state.settings, projectPath: savedProjectPath },
      }))
      useChatStore.setState({ activeSessionId: CHAT.id, activeSession: { ...CHAT, messages: [] } })
      await renderSidebar()

      await userEvent.click(screen.getByRole('button', { name: 'New session' }))

      expect(useChatStore.getState().draftSession).toEqual(
        expect.objectContaining({ projectPath: null }),
      )
    },
  )

  // The saved project (PROJECT) can still name the project the person left while the chat route
  // clears it for a Chat (ADR 0076).
  it.each([
    [PROJECT_SESSION, true],
    [CHAT, false],
  ])(
    'marks the project current only while one of its Sessions is open: %o',
    async (open, current) => {
      useChatStore.setState({ activeSessionId: open.id, activeSession: { ...open, messages: [] } })
      await renderSidebar()

      const name = document.querySelector('[data-qa="sidebar-project-name"]')
      expect(name?.textContent).toBe('openwaggle')
      expect(name?.classList.contains('text-text-primary')).toBe(current)
    },
  )

  // A section with nothing to list shows only its heading (ADR 0093).
  it('shows only its heading when there are no Chats', async () => {
    resetStores([PROJECT_SESSION])
    await renderSidebar()
    expect(within(chatsSection()).queryByRole('list')).toBeNull()
    expect(within(chatsSection()).getByText('Chats')).toBeInTheDocument()
  })

  it('gives way to the search list, where a Chat says "Chat" for its project', async () => {
    useSidebarFilterStore.setState({ query: 'gift' })
    await renderSidebar()
    expect(screen.queryByRole('region', { name: 'Chats' })).toBeNull()
    const row = screen.getByRole('option', { name: /Gift ideas for dad/ })
    expect(row.querySelector('[data-qa="sidebar-search-result-place"]')?.textContent).toBe('Chat')
  })

  it("shows a Chat's Workers with their Chat, as a project shows a Queen's", async () => {
    resetStores([PROJECT_SESSION, QUEEN_CHAT, CHAT_WORKER])
    useSidebarViewStore.getState().setRowDensity('chats', 'card')
    await renderSidebar()

    const chats = chatsSection()
    expect(within(chats).queryByText('Compare flight prices')).toBeNull()
    expect(within(chats).getByText('Gift ideas for dad')).toBeInTheDocument()
    expect(chats.querySelector('[data-qa="sidebar-session-lineage"]')).not.toBeNull()
  })

  it('keeps the Chat highlighted while one of its Workers is open', async () => {
    resetStores([PROJECT_SESSION, QUEEN_CHAT, CHAT_WORKER])
    useChatStore.setState({ activeSessionId: CHAT_WORKER.id })
    await renderSidebar()

    const home = chatsSection().querySelector('[data-qa="sidebar-session-row-hive-home"]')
    expect(home?.textContent).toContain('Gift ideas for dad')
  })

  it('lists a Worker a search matches, naming the Chat that spawned it', async () => {
    resetStores([PROJECT_SESSION, QUEEN_CHAT, CHAT_WORKER])
    useSidebarFilterStore.setState({ query: 'flight' })
    await renderSidebar()

    const row = screen.getByRole('option', { name: /Compare flight prices/ })
    expect(row.querySelector('[data-qa="sidebar-search-result-place"]')?.textContent).toBe(
      'Spawned by Gift ideas for dad · Chat',
    )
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

  it('lists a pinned Chat under Pinned only, leaving Chats its heading', async () => {
    const pin = { sessionId: CHAT.id, pinnedAt: 1, sortKey: 'a' }
    ipc.listPinnedSessions.mockResolvedValue([pin])
    usePinnedSessionsStore.setState({ pins: [pin], sortMode: 'manual' })
    await renderSidebar()

    const pinned = await screen.findByRole('region', { name: 'Pinned sessions' })
    expect(within(pinned).getByText('Gift ideas for dad')).toBeInTheDocument()
    expect(within(chatsSection()).queryByText('Gift ideas for dad')).toBeNull()
  })

  it('asks before deleting a Chat, saying its folder and its files move to the Trash', async () => {
    await renderSidebar()

    const dialog = await chooseDeleteOnTheChat()

    expect(
      await within(dialog).findByText(
        "The chat is deleted. Its folder, with 3 files, moves to the Trash. The agent won't find this chat in searches anymore.",
      ),
    ).toBeInTheDocument()
    expect(ipc.getChatFolderContents).toHaveBeenCalledWith(CHAT.id)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    expect(ipc.deleteSession).toHaveBeenCalledWith(CHAT.id)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('keeps the Chat when the person cancels', async () => {
    await renderSidebar()

    const dialog = await chooseDeleteOnTheChat()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    expect(ipc.deleteSession).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('says where the folder is when the Trash refused it', async () => {
    const folder = CHAT.chatFolderPath
    ipc.deleteSession.mockResolvedValueOnce({
      keptChatFolders: [{ sessionId: CHAT.id, path: folder }],
    })
    await renderSidebar()

    const dialog = await chooseDeleteOnTheChat()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))

    await vi.waitFor(() =>
      expect(useUIStore.getState().toastData).toEqual(
        expect.objectContaining({
          message: `Deleted, but the chat folder could not be moved to the Trash. It is still at ${folder}.`,
          persistent: true,
          action: expect.objectContaining({ label: 'Reveal in Finder' }),
        }),
      ),
    )
  })
})
