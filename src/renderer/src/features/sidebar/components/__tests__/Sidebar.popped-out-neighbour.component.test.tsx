import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionCatalogPage, SessionSummary } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { QueryClientProvider } from '@tanstack/react-query'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installSessionSelectionGuard, useChatStore } from '@/features/chat/state'
import { useSessionStatusStore, useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { createRendererQueryClient } from '@/queries/query-client'
import { useUIStore } from '@/shell/ui-store'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { usePinnedSessionsStore } from '../../state/pinned-sessions-store'
import { useSidebarFilterStore } from '../../state/sidebar-filter-store'
import { useSidebarViewStore } from '../../state/sidebar-view-store'
import { Sidebar } from '../Sidebar'

const PROJECT = '/repo/openwaggle'

function projectSession(id: string, title: string, updatedAt: number) {
  const session: SessionSummary = {
    id: SessionId(id),
    title,
    projectPath: PROJECT,
    createdAt: 1,
    updatedAt,
  }
  return session
}

// In display order: the open Session, then the popped-out one, then another.
const OPEN = projectSession('open', 'Open session', 3)
const POPPED_OUT = projectSession('popped-out', 'Popped-out session', 2)
const LAST = projectSession('last', 'Last session', 1)

const ipc = vi.hoisted(() => ({
  archiveSession: vi.fn(async () => undefined),
  deleteSession: vi.fn(async () => ({ keptChatFolders: [] })),
  // The native confirmation, which automation cannot answer (QA ran the delete here instead).
  showConfirm: vi.fn(async () => true),
  listSessionCatalogPage: vi.fn<(archived: boolean) => Promise<SessionCatalogPage>>(),
  listPinnedSessions: vi.fn(async () => []),
  getGitStatus: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(ipc),
}))

let removeGuard: () => void = () => undefined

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
  useChatStore.setState({
    sessions: [...sessions],
    sessionById: new Map(),
    missingSessionIds: new Set(),
    draftSession: null,
    activeSessionId: OPEN.id,
    activeSession: { ...OPEN, messages: [] },
    error: null,
  })
  useSessionStore.setState({
    ...useSessionStore.getInitialState(),
    sessions: [...sessions],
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

beforeEach(() => {
  resetStores([OPEN, POPPED_OUT, LAST])
  ipc.archiveSession.mockClear()
  ipc.deleteSession.mockClear()
  ipc.showConfirm.mockClear()
  // After the archive the catalog lists the two that are left.
  ipc.listSessionCatalogPage.mockImplementation(async (archived) => ({
    sessions: archived ? [] : [POPPED_OUT, LAST],
  }))
  // The main window's guard while POPPED_OUT is in its pop-out (`installMainWindowStoreGuard`).
  removeGuard = installSessionSelectionGuard({
    allowsSession: (sessionId) => sessionId !== POPPED_OUT.id,
    allowsDraft: true,
  })
})

afterEach(() => removeGuard())

// Landing on the popped-out Session would take it back from its pop-out.
it('lands on the next Session it may show when the open one is archived, not the popped-out one', async () => {
  await renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <Sidebar />
    </QueryClientProvider>,
  )

  await userEvent.click(
    screen.getByRole('button', { name: 'Open session actions for Open session' }),
  )
  await userEvent.click(screen.getByText('Archive session'))

  await vi.waitFor(() => expect(useChatStore.getState().activeSessionId).toBe(LAST.id))
  expect(ipc.archiveSession).toHaveBeenCalledExactlyOnceWith(OPEN.id)
})

// Decision 20: the user archives or deletes the popped-out Session from its row. The main process
// closes its pop-out when the channel answers (`session-details-pop-out.unit.test.ts`).
it.each([
  { action: 'Archive session', channel: 'archiveSession' as const, confirms: false },
  { action: 'Delete session', channel: 'deleteSession' as const, confirms: true },
])('$action on the popped-out Session’s row asks the Host for it', async (row) => {
  await renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <Sidebar />
    </QueryClientProvider>,
  )

  await userEvent.click(
    screen.getByRole('button', { name: 'Open session actions for Popped-out session' }),
  )
  await userEvent.click(screen.getByText(row.action))

  await vi.waitFor(() => expect(ipc[row.channel]).toHaveBeenCalledExactlyOnceWith(POPPED_OUT.id))
  expect(ipc.showConfirm).toHaveBeenCalledTimes(row.confirms ? 1 : 0)
  // The open Session stays: nothing moves the main window.
  expect(useChatStore.getState().activeSessionId).toBe(OPEN.id)
})
