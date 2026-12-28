import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { OwnedChatFolder } from '@shared/types/chat-folder'
import type { SessionSummary } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useProviderStore } from '@/features/providers/state'
import { useSessionStatusStore, useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { createRendererQueryClient } from '@/queries/query-client'
import { useUIStore } from '@/shell/ui-store'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { usePinnedSessionsStore } from '../../state/pinned-sessions-store'
import { useSidebarFilterStore } from '../../state/sidebar-filter-store'
import { DEFAULT_DETAILED_ROWS } from '../../state/sidebar-view-fields'
import { useSidebarViewStore } from '../../state/sidebar-view-store'

const ipc = vi.hoisted(() => ({
  getGitStatus: vi.fn(),
  getChatFolderContents: vi.fn<() => Promise<OwnedChatFolder | null>>(async () => null),
  deleteSession: vi.fn(async () => ({ keptChatFolders: [] })),
  showConfirm: vi.fn(async () => true),
  listPinnedSessions: vi.fn(async () => []),
  listSessions: vi.fn(async () => []),
  moveChatToProject: vi.fn(),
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

/** The person moves a Chat to a project from its row menu (ADR 0076, issue #577 slice 6). */

const OPENWAGGLE = '/repo/openwaggle'
const GOSAFE = '/repo/gosafe'
const PROJECT_SESSION = {
  id: SessionId('project-session'),
  title: 'Fix provider scoping',
  projectPath: OPENWAGGLE,
  createdAt: 1,
  updatedAt: 2,
} satisfies SessionSummary
const CHAT = {
  id: SessionId('chat-1'),
  title: 'Why gosafe login is slow',
  projectPath: null,
  chatFolderPath: '/home/.openwaggle/chats/2026-12-04-why-gosafe-login-is-slow-chat0001',
  createdAt: 3,
  updatedAt: 4,
  lineage: { role: 'queen', directWorkerCount: 1, activeDirectWorkerCount: 0 },
} satisfies SessionSummary
const CHAT_WORKER = {
  id: SessionId('chat-worker'),
  title: 'Profile the login query',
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
  },
} satisfies SessionSummary

function resetStores(sessions: readonly SessionSummary[] = [PROJECT_SESSION, CHAT, CHAT_WORKER]) {
  usePreferencesStore.setState({
    ...usePreferencesStore.getInitialState(),
    settings: {
      ...DEFAULT_SETTINGS,
      projectPath: OPENWAGGLE,
      selectedModel: SupportedModelId('openai/gpt-5'),
      recentProjects: [OPENWAGGLE, GOSAFE],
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
  useSidebarFilterStore.setState({ query: '' })
  useSidebarViewStore.setState({
    sessionSortMode: 'recent',
    projectExpandedByPath: {},
    detailedRows: DEFAULT_DETAILED_ROWS,
    projectsFolded: false,
    chatsFolded: false,
  })
}

function renderSidebar(initialPath?: string) {
  return renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <Sidebar />
    </QueryClientProvider>,
    initialPath,
  )
}

async function openRowMenu(title: string, initialPath?: string) {
  const view = await renderSidebar(initialPath)
  await userEvent.click(screen.getByRole('button', { name: `Open session actions for ${title}` }))
  return view
}

const moveItem = () => screen.queryByRole('button', { name: /Move to project…/ })
const offeredMoveItem = () => screen.getByRole('button', { name: /Move to project…/ })

describe('Moving a Chat to a project from the sidebar', () => {
  beforeEach(() => {
    resetStores()
    ipc.moveChatToProject.mockReset().mockResolvedValue({ ...CHAT, projectPath: GOSAFE })
  })

  it('offers Move to project… on a Chat, and moves it to the project the person picks', async () => {
    await openRowMenu(CHAT.title)
    await userEvent.click(offeredMoveItem())

    const dialog = await screen.findByRole('dialog', { name: `Move "${CHAT.title}" to a project` })
    expect(
      within(dialog).getByText(
        "The next message runs in the project's folder, with its instructions and settings. Files from this chat stay in its folder.",
      ),
    ).toBeInTheDocument()
    const project = within(dialog).getByRole('combobox', { name: 'Project' })
    expect(
      within(project)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['openwaggle', 'gosafe'])
    await userEvent.selectOptions(project, 'gosafe')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move' }))

    expect(ipc.moveChatToProject).toHaveBeenCalledWith(CHAT.id, GOSAFE)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('unfolds Projects and the project, so the moved Chat shows where it went', async () => {
    useSidebarViewStore.setState({ projectsFolded: true })
    await openRowMenu(CHAT.title)
    await userEvent.click(offeredMoveItem())
    const dialog = await screen.findByRole('dialog', { name: `Move "${CHAT.title}" to a project` })
    await userEvent.selectOptions(
      within(dialog).getByRole('combobox', { name: 'Project' }),
      'gosafe',
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move' }))

    await vi.waitFor(() => expect(useSidebarViewStore.getState().projectsFolded).toBe(false))
    expect(useSidebarViewStore.getState().projectExpandedByPath[GOSAFE]).toBe(true)
  })

  it('keeps a file from the Chat folder open in the Files panel once the folder is the project', async () => {
    const { router } = await openRowMenu(
      CHAT.title,
      `/sessions/${CHAT.id}?panel=file&filePath=notes.md`,
    )
    await userEvent.click(offeredMoveItem())
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Move' }),
    )

    await vi.waitFor(() =>
      expect(router.state.location.search).toMatchObject({
        panel: 'file',
        filePath: 'notes.md',
        fileRoot: CHAT.chatFolderPath,
      }),
    )
  })

  it('says why the Host refused, and keeps the dialog open', async () => {
    ipc.moveChatToProject.mockRejectedValue(
      new Error('This chat is running. Move it to a project once it has finished.'),
    )
    await openRowMenu(CHAT.title)
    await userEvent.click(offeredMoveItem())
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'This chat is running. Move it to a project once it has finished.',
    )
  })

  it('disables Move to project… while the Chat is running, and says why', async () => {
    useSessionStatusStore.setState({ statuses: new Map([[CHAT.id, 'working']]) })
    await openRowMenu(CHAT.title)

    const item = offeredMoveItem()
    expect(item).toBeDisabled()
    expect(item).toHaveAccessibleName('Move to project…')
    expect(item).toHaveAccessibleDescription('Available once this chat finishes its run.')
    expect(within(item).getByText('Available once this chat finishes its run.')).toBeVisible()
  })

  it('never offers it for a Session in a project', async () => {
    await openRowMenu(PROJECT_SESSION.title)
    expect(screen.getByText('Rename session')).toBeInTheDocument()
    expect(moveItem()).toBeNull()
  })

  it("never offers it for a Chat's Worker, which stays in the Chat folder", async () => {
    // Workers live in the Hive panel; the search list is where the sidebar lists one.
    useSidebarFilterStore.setState({ query: 'login query' })
    await renderSidebar()
    fireEvent.contextMenu(screen.getByRole('option', { name: new RegExp(CHAT_WORKER.title) }))
    expect(screen.getByText('Rename session')).toBeInTheDocument()
    expect(moveItem()).toBeNull()
  })
})

describe('A Chat moved to a project, in the sidebar', () => {
  it('leaves Chats for its project, and keeps its earlier Workers with it', async () => {
    // The Host names the Workers the Queen's line reports (ADR 0051, amended 2026-12-22).
    const moved = {
      ...CHAT,
      projectPath: GOSAFE,
      chatFolderPath: undefined,
      lineage: {
        ...CHAT.lineage,
        workerAttention: { needYouSessionIds: [], waitingSessionIds: [CHAT_WORKER.id] },
      },
    }
    resetStores([PROJECT_SESSION, moved, CHAT_WORKER])
    // The Queen's waiting Workers are named on the second line.
    useSidebarViewStore.getState().toggleDetailedRows('projects')
    await renderSidebar()

    const chats = screen.getByRole('region', { name: 'Chats' })
    expect(within(chats).queryByText(CHAT.title)).toBeNull()
    expect(within(chats).queryByText(CHAT_WORKER.title)).toBeNull()
    const row = screen.getByText(CHAT.title).closest('li')
    expect(row?.querySelector('[data-qa="sidebar-row-worker-waiting"]')?.textContent).toBe(
      `1 waiting for ${CHAT.title}`,
    )
    expect(row?.closest('section')?.getAttribute('aria-label')).not.toBe('Chats')
  })
})

describe('Deleting a Session moved out of Chats', () => {
  const MOVED = { ...CHAT, projectPath: GOSAFE, chatFolderPath: undefined }
  const FOLDER = '/home/.openwaggle/chats/2026-12-04-why-gosafe-login-is-slow-chat0001'

  beforeEach(() => {
    resetStores([PROJECT_SESSION, MOVED])
    ipc.deleteSession.mockClear()
    ipc.showConfirm.mockClear()
    ipc.getChatFolderContents.mockReset().mockResolvedValue(null)
  })

  it('says the Chat folder it still owns moves to the Trash, naming it and its files', async () => {
    ipc.getChatFolderContents.mockResolvedValue({
      path: FOLDER,
      fileCount: 3,
      fileCountCapped: false,
    })
    await openRowMenu(CHAT.title)
    await userEvent.click(screen.getByText('Delete session'))

    const dialog = await screen.findByRole('dialog', { name: `Delete \u201c${CHAT.title}\u201d?` })
    expect(
      await within(dialog).findByText(
        "The session is deleted. The chat folder it started in, \u201c2026-12-04-why-gosafe-login-is-slow-chat0001\u201d, with 3 files, moves to the Trash. The project's files stay. Every Worker under it is deleted with it. The agent won't find this session in searches anymore.",
      ),
    ).toBeInTheDocument()
    expect(ipc.getChatFolderContents).toHaveBeenCalledWith(CHAT.id)
    expect(ipc.showConfirm).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    expect(ipc.deleteSession).toHaveBeenCalledWith(CHAT.id)
  })

  it('keeps the ordinary confirmation for a project Session that never was a Chat', async () => {
    await openRowMenu(PROJECT_SESSION.title)
    await userEvent.click(screen.getByText('Delete session'))

    await vi.waitFor(() =>
      expect(ipc.showConfirm).toHaveBeenCalledWith(
        'Delete this session?',
        "This cannot be undone. The agent won't find this session in searches anymore.",
      ),
    )
    expect(ipc.getChatFolderContents).toHaveBeenCalledWith(PROJECT_SESSION.id)
    expect(screen.queryByRole('dialog')).toBeNull()
    await vi.waitFor(() => expect(ipc.deleteSession).toHaveBeenCalledWith(PROJECT_SESSION.id))
  })
})
