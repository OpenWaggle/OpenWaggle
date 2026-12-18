import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fireEvent, screen } from '@testing-library/react'
import { useChatStore } from '@/features/chat/state'
import { useProviderStore } from '@/features/providers/state'
import { useSessionStatusStore, useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { useUIStore } from '@/shell/ui-store'
import { usePinnedSessionsStore } from '../../state/pinned-sessions-store'
import { useSidebarFilterStore } from '../../state/sidebar-filter-store'
import { useSidebarViewStore } from '../../state/sidebar-view-store'

/** What the Host answers a search with, per cursor (no cursor is the first page), and by id. */
export const host = {
  pages: new Map<string, { sessions: SessionSummary[]; nextCursor?: string }>(),
  byId: new Map<string, SessionSummary>(),
}

function hostList(sessions: readonly SessionSummary[], nextCursor?: string) {
  return {
    contractVersion: 2,
    requestId: 'sidebar-search',
    outcome: {
      operation: 'list' as const,
      sessions: sessions.map((session) => ({
        sessionId: String(session.id),
        title: session.title,
        projectPath: session.projectPath,
        archived: false,
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
        lineageRole: 'independent' as const,
        directWorkerCount: 0,
      })),
      totalCount: sessions.length,
      ...(nextCursor === undefined ? {} : { nextCursor }),
    },
  }
}

/** The preload members the sidebar reads, with the Host's search answering from `host`. */
export function searchHostApi() {
  return {
    getGitStatus: async () => undefined,
    onGitWorkingTreeChanged: () => () => {},
    onSessionHostEvent: () => () => {},
    listPinnedSessions: async () => [],
    listSessionsByIds: async (ids: readonly string[]) =>
      ids.flatMap((id) => {
        const session = host.byId.get(id)
        return session === undefined ? [] : [session]
      }),
    querySessionControl: async (request: { query: { searchText?: string; cursor?: string } }) => {
      if (request.query.searchText === undefined) return hostList([])
      const page = host.pages.get(request.query.cursor ?? '')
      return hostList(page?.sessions ?? [], page?.nextCursor)
    },
    openPath: async () => undefined,
    showConfirm: async () => false,
    updateSettings: async () => undefined,
  }
}

export const ALPHA = '/repo/alpha'
const BETA = '/repo/beta'
const TOOLS = '/repo/audit-tools'

export function session(id: string, title: string, projectPath: string | null, updatedAt: number) {
  return { id: SessionId(id), title, projectPath, createdAt: 1, updatedAt } satisfies SessionSummary
}

export const STARTS = session('starts', 'Audit the login', ALPHA, 10)
export const WORD = session('word', 'Run an audit', BETA, 30)
export const CONTAINS = session('contains', 'Reaudit cache', ALPHA, 50)
const PROJECT_ONLY = session('project-only', 'Fix the cache', TOOLS, 40)
export const QUIET = session('quiet', 'Quiet session', ALPHA, 60)
const WORKER = {
  ...session('worker', 'Audit worker', ALPHA, 5),
  lineage: {
    role: 'worker',
    parentSessionId: STARTS.id,
    parentTitle: STARTS.title,
    hiveRootSessionId: STARTS.id,
    directWorkerCount: 0,
    activeDirectWorkerCount: 0,
  },
} satisfies SessionSummary

const LOADED = [STARTS, WORD, CONTAINS, PROJECT_ONLY, QUIET, WORKER]

export function resetSearchStores() {
  usePreferencesStore.setState({
    ...usePreferencesStore.getInitialState(),
    settings: {
      ...DEFAULT_SETTINGS,
      projectPath: ALPHA,
      selectedModel: SupportedModelId('openai/gpt-5'),
      recentProjects: [ALPHA, BETA, TOOLS],
    },
    isLoaded: true,
  })
  useProviderStore.setState({
    ...useProviderStore.getInitialState(),
    baseProviderModels: [],
    providerModels: [],
  })
  useChatStore.setState({
    sessions: [...LOADED],
    sessionById: new Map(),
    missingSessionIds: new Set(),
    draftSession: null,
    activeSessionId: null,
    activeSession: null,
    error: null,
  })
  useSessionStore.setState({
    ...useSessionStore.getInitialState(),
    sessions: [...LOADED],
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
  useSidebarFilterStore.setState(useSidebarFilterStore.getInitialState())
  useSidebarViewStore.setState({ sessionSortMode: 'recent', projectExpandedByPath: {} })
  host.pages.clear()
  host.byId.clear()
  // jsdom lays nothing out, so it has no scrollIntoView for the highlight to call.
  Element.prototype.scrollIntoView ??= function scrollIntoView() {}
}

export const searchField = () => screen.getByRole('combobox', { name: 'Search sessions' })

export const resultTitles = () =>
  [...document.querySelectorAll('[data-qa="sidebar-search-result-title"]')].map(
    (title) => title.textContent ?? '',
  )

export function typeQuery(query: string) {
  fireEvent.change(searchField(), { target: { value: query } })
}

export function openSearch() {
  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
}
