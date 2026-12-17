import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { OwnedChatFolder, SessionDeletionResult } from '@shared/types/chat-folder'
import type { SessionSavedNote } from '@shared/types/memory'
import type { PinnedSession, SessionSummary } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { QueryClientProvider } from '@tanstack/react-query'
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
import { usePinnedSessionsStore } from '../../state/pinned-sessions-store'
import { useSidebarFilterStore } from '../../state/sidebar-filter-store'
import { useSidebarViewStore } from '../../state/sidebar-view-store'

const PROJECT = '/repo/openwaggle'
const CHAT_FOLDER = '/home/.openwaggle/chats/2026-11-12-plan-the-lisbon-trip-chat0001'

const ipc = vi.hoisted(() => ({
  getGitStatus: vi.fn(),
  getChatFolderContents: vi.fn<(id: string) => Promise<OwnedChatFolder | null>>(),
  listSessionSavedNotes: vi.fn<(ids: string[]) => Promise<SessionSavedNote[]>>(),
  deleteSession: vi.fn<() => Promise<SessionDeletionResult>>(),
  showConfirm: vi.fn(async () => true),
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

const PROJECT_SESSION = {
  id: SessionId('project-session'),
  title: 'Fix provider scoping',
  projectPath: PROJECT,
  createdAt: 1,
  updatedAt: 2,
} satisfies SessionSummary
const CHAT = {
  id: SessionId('chat-1'),
  title: 'Plan the Lisbon trip',
  projectPath: null,
  chatFolderPath: CHAT_FOLDER,
  createdAt: 3,
  updatedAt: 4,
} satisfies SessionSummary

function saved(sessionId: string, noteId: string, text: string) {
  const note: SessionSavedNote = { sessionId, noteId, scope: 'personal', text }
  return note
}

const CHAT_NOTES = [
  saved(CHAT.id, 'n_1', 'Answers in Spanish'),
  saved(CHAT.id, 'n_2', 'Uses metric units'),
]

function resetStores() {
  const sessions = [PROJECT_SESSION, CHAT]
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
  useSidebarFilterStore.setState({ activeState: null, query: '' })
  useSidebarViewStore.setState({ sessionSortMode: 'recent', projectExpandedByPath: {} })
}

async function chooseDelete(title: string) {
  await renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <Sidebar />
    </QueryClientProvider>,
  )
  await userEvent.click(screen.getByRole('button', { name: `Open session actions for ${title}` }))
  await userEvent.click(screen.getByText('Delete session'))
  return screen.findByRole('dialog', { name: `Delete “${title}”?` })
}

describe('deleting a Session that saved notes (Memory)', () => {
  beforeEach(() => {
    resetStores()
    ipc.getChatFolderContents
      .mockReset()
      .mockImplementation(async (id) =>
        id === CHAT.id ? { path: CHAT_FOLDER, fileCount: 3, fileCountCapped: false } : null,
      )
    ipc.listSessionSavedNotes
      .mockReset()
      .mockImplementation(async ([id]) => (id === CHAT.id ? CHAT_NOTES : []))
    ipc.deleteSession.mockReset().mockResolvedValue({ keptChatFolders: [] })
    ipc.showConfirm.mockClear()
  })

  it('keeps the notes unless the person ticks the box, which starts off', async () => {
    const dialog = await chooseDelete(CHAT.title)

    const option = await within(dialog).findByRole('checkbox', {
      name: 'Also delete the 2 notes this chat saved',
    })
    expect(option).not.toBeChecked()
    expect(within(dialog).getByText('Otherwise they stay in your Personal notes.')).toBeVisible()
    expect(ipc.listSessionSavedNotes).toHaveBeenCalledWith([CHAT.id])
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))

    expect(ipc.deleteSession).toHaveBeenCalledWith(CHAT.id)
  })

  it('lists the notes on Show notes, and deletes them with the Chat when ticked', async () => {
    const dialog = await chooseDelete(CHAT.title)

    const show = await within(dialog).findByRole('button', { name: 'Show notes' })
    await userEvent.click(show)
    expect(within(dialog).getByRole('list')).toHaveTextContent(
      'Answers in SpanishUses metric units',
    )
    expect(within(dialog).getByRole('button', { name: 'Hide notes' })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await userEvent.click(
      within(dialog).getByRole('checkbox', { name: 'Also delete the 2 notes this chat saved' }),
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))

    expect(ipc.deleteSession).toHaveBeenCalledWith(CHAT.id, { deleteSavedNotes: true })
  })

  it("asks in the app's dialog for a project Session that saved a note, naming it a Session", async () => {
    ipc.listSessionSavedNotes.mockResolvedValue([saved(PROJECT_SESSION.id, 'n_3', 'Prefers pnpm')])

    const dialog = await chooseDelete(PROJECT_SESSION.title)

    expect(
      within(dialog).getByText(
        "The session is deleted. This cannot be undone. The agent won't find this session in searches anymore.",
      ),
    ).toBeVisible()
    expect(
      await within(dialog).findByRole('checkbox', {
        name: 'Also delete the note this session saved',
      }),
    ).not.toBeChecked()
    expect(within(dialog).getByText('Otherwise it stays in your Personal notes.')).toBeVisible()
    expect(ipc.showConfirm).not.toHaveBeenCalled()
  })

  it('says so when the Session went but its notes could not be deleted', async () => {
    ipc.deleteSession.mockResolvedValue({
      keptChatFolders: [],
      savedNotes: { deleted: 0, failure: 'The notes folder is missing.' },
    })
    const dialog = await chooseDelete(CHAT.title)

    await userEvent.click(
      await within(dialog).findByRole('checkbox', {
        name: 'Also delete the 2 notes this chat saved',
      }),
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))

    await vi.waitFor(() =>
      expect(useUIStore.getState().toastData).toEqual(
        expect.objectContaining({
          message: 'Deleted, but kept some of its notes: The notes folder is missing.',
        }),
      ),
    )
  })
})
