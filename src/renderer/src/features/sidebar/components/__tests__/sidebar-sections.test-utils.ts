import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { screen } from '@testing-library/react'
import { useChatStore } from '@/features/chat/state'
import { useProviderStore } from '@/features/providers/state'
import { useSessionStatusStore, useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { SIDEBAR_PAGE_IDS } from '@/shared/lib/sidebar-pages'
import { useUIStore } from '@/shell/ui-store'
import { usePinnedSessionsStore } from '../../state/pinned-sessions-store'
import { useSidebarFilterStore } from '../../state/sidebar-filter-store'
import { SIDEBAR_DEFAULT_WIDTH_PX } from '../../lib/sidebar-width'
import { DEFAULT_CHATS_HEIGHT_PX, DEFAULT_DETAILED_ROWS } from '../../state/sidebar-view-fields'
import { useSidebarViewStore } from '../../state/sidebar-view-store'

/*
 * The Sidebar sections suites' fixtures (ADR 0093): the sections and pages, and the Chats
 * height. Each suite mocks the router, the window and the preload itself.
 */

const PROJECT = '/repo/alpha'
const SESSIONS = [
  { id: SessionId('s-1'), title: 'Project work', projectPath: PROJECT, createdAt: 1, updatedAt: 2 },
  {
    id: SessionId('c-1'),
    title: 'A chat',
    projectPath: null,
    chatFolderPath: '/home/.openwaggle/chats/a-chat',
    createdAt: 3,
    updatedAt: 4,
  },
] satisfies SessionSummary[]

/** The stores as a Sidebar with one project, one Session and one Chat opens. */
export function resetSidebarStores() {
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
    sessions: SESSIONS,
    sessionById: new Map(),
    missingSessionIds: new Set(),
    draftSession: null,
    activeSessionId: null,
    activeSession: null,
    error: null,
  })
  useSessionStore.setState({
    ...useSessionStore.getInitialState(),
    sessions: SESSIONS,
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
  useUIStore.setState({
    ...useUIStore.getInitialState(),
    sidebarOpen: true,
    sidebarMobileOpen: false,
  })
  usePinnedSessionsStore.setState({ pins: [], sortMode: 'manual' })
  useSidebarFilterStore.setState(useSidebarFilterStore.getInitialState())
  useSidebarViewStore.setState({
    sessionSortMode: 'recent',
    projectExpandedByPath: {},
    sectionOrder: 'projects-first',
    chatsHeightPx: DEFAULT_CHATS_HEIGHT_PX,
    sidebarWidthPx: SIDEBAR_DEFAULT_WIDTH_PX,
    pageOrder: SIDEBAR_PAGE_IDS,
    pagesFolded: false,
    projectsFolded: false,
    chatsFolded: false,
    rowDensity: { pinned: 'oneline', projects: 'oneline', chats: 'oneline' },
    detailedRows: DEFAULT_DETAILED_ROWS,
  })
}

export const qa = (name: string) => [
  ...document.querySelectorAll<HTMLElement>(`[data-qa="${name}"]`),
]
export const resizeHandle = () => screen.getByRole('separator', { name: 'Resize Chats' })
