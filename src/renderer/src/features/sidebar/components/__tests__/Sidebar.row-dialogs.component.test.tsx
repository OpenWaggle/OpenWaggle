import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, screen } from '@testing-library/react'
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

const ipc = vi.hoisted(() => ({
  getGitStatus: vi.fn(),
  getChatFolderContents: vi.fn(async () => ({
    path: '/home/.openwaggle/chats/2026-12-04-lisbon-weekend-chat0001',
    fileCount: 2,
    fileCountCapped: false,
  })),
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

/**
 * The row menu's dialogs open from inside the row, which has its own context menu and hover title.
 * A right-click in a dialog belongs to the dialog, and the row's title never shows over it.
 */

const PROJECT = '/repo/openwaggle'
const CHAT = {
  id: SessionId('chat-1'),
  title: 'Lisbon weekend',
  projectPath: null,
  chatFolderPath: '/home/.openwaggle/chats/2026-12-04-lisbon-weekend-chat0001',
  createdAt: 3,
  updatedAt: 4,
} satisfies SessionSummary

function resetStores() {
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
  useChatStore.setState({ ...useChatStore.getInitialState(), sessions: [CHAT] })
  useSessionStore.setState({ ...useSessionStore.getInitialState(), sessions: [CHAT] })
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

async function chooseFromRowMenu(item: string) {
  await renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <Sidebar />
    </QueryClientProvider>,
  )
  await userEvent.click(
    screen.getByRole('button', { name: `Open session actions for ${CHAT.title}` }),
  )
  await userEvent.click(screen.getByRole('button', { name: item }))
  return screen.findByRole('dialog')
}

/** The row's menu, open behind the dialog when a right-click reached the row. */
const rowMenuItem = () => screen.queryByRole('button', { name: 'Rename session' })

describe("The sidebar row menu's dialogs", () => {
  beforeEach(resetStores)

  it.each(['Delete session', 'Move to project…'])(
    'keep a right-click inside %s to the dialog, outside the row and its hover title',
    async (item) => {
      const dialog = await chooseFromRowMenu(item)
      expect(rowMenuItem()).toBeNull()

      fireEvent.contextMenu(dialog.querySelector('h2') ?? dialog)

      expect(rowMenuItem()).toBeNull()
      expect(dialog.closest('li')).toBeNull()
      expect(dialog.closest('[title]')).toBeNull()
    },
  )
})
