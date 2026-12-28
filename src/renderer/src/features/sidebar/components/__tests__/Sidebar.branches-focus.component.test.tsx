import { SessionBranchId, SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionBranch, SessionCatalogPage, SessionSummary } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import {
  useSessionBranchChangesStore,
  useSessionStatusStore,
  useSessionStore,
} from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { createRendererQueryClient } from '@/queries/query-client'
import { useUIStore } from '@/shell/ui-store'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { usePinnedSessionsStore } from '../../state/pinned-sessions-store'
import { useSidebarFilterStore } from '../../state/sidebar-filter-store'
import { useSidebarViewStore } from '../../state/sidebar-view-store'
import { Sidebar } from '../Sidebar'

const PROJECT = '/repo/openwaggle'
const SESSION = SessionId('work')

function branch(id: string, name: string, overrides: Partial<SessionBranch> = {}) {
  const made: SessionBranch = {
    id: SessionBranchId(`${String(SESSION)}:${id}`),
    sessionId: SESSION,
    sourceNodeId: null,
    headNodeId: null,
    name,
    isMain: id === 'main',
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  }
  return made
}

const MAIN = branch('main', 'main')
const FIX = branch('fix', 'Fix tests')
const TRY = branch('try', 'Try another')

function sessionWith(branches: readonly SessionBranch[], collapsed = false) {
  const session: SessionSummary = {
    id: SESSION,
    title: 'Work',
    projectPath: PROJECT,
    createdAt: 1,
    updatedAt: 1,
    branches,
    treeUiState: {
      sessionId: SESSION,
      expandedNodeIds: [],
      expandedNodeIdsTouched: false,
      branchesSidebarCollapsed: collapsed,
      updatedAt: 1,
    },
  }
  return session
}

/** What the Host has; the catalog reads it, and the test changes it when the Host commits. */
const hostState = vi.hoisted(() => {
  const state: { session: SessionSummary | null } = { session: null }
  return state
})

const ipc = vi.hoisted(() => ({
  archiveSessionBranch: vi.fn<() => Promise<void>>(),
  renameSessionBranch: vi.fn<() => Promise<void>>(),
  updateSessionTreeUiState: vi.fn<() => Promise<void>>(),
  getSessionTree: vi.fn(async () => null),
  listSessionCatalogPage: vi.fn<(archived: boolean) => Promise<SessionCatalogPage>>(),
  listPinnedSessions: vi.fn(async () => []),
  getGitStatus: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(ipc),
}))

function host(session: SessionSummary) {
  hostState.session = session
}

function resetStores(session: SessionSummary) {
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
    sessions: [session],
    sessionById: new Map(),
    missingSessionIds: new Set(),
    draftSession: null,
    activeSessionId: null,
    activeSession: null,
    error: null,
  })
  useSessionStore.setState({ ...useSessionStore.getInitialState(), sessions: [session] })
  useSessionStatusStore.setState({
    statuses: new Map(),
    completedAt: new Map(),
    lastVisitedAt: new Map(),
    phases: new Map(),
  })
  useSessionBranchChangesStore.setState({
    archives: new Map(),
    renames: new Map(),
    collapses: new Map(),
  })
  useUIStore.setState({ ...useUIStore.getInitialState(), sidebarOpen: true })
  usePinnedSessionsStore.setState({ pins: [], sortMode: 'manual' })
  useSidebarFilterStore.setState({ query: '' })
  useSidebarViewStore.setState({ sessionSortMode: 'recent', projectExpandedByPath: {} })
}

/** Host calls that answer when the test says so, in the order they were made. */
const unanswered: PromiseWithResolvers<void>[] = []

function answerLater(mock: typeof ipc.archiveSessionBranch) {
  const answers: PromiseWithResolvers<void>[] = []
  mock.mockImplementation(() => {
    const answer = Promise.withResolvers<void>()
    answers.push(answer)
    unanswered.push(answer)
    return answer.promise
  })
  return answers
}

/** Lets the Host's answer, and the reads after it, land. */
async function settle() {
  await act(() => new Promise((resolve) => setTimeout(resolve, 150)))
}

async function renderSidebar() {
  await renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <Sidebar />
    </QueryClientProvider>,
  )
  // The branch rows load on demand.
  await screen.findAllByRole('button', { name: /^Open branch actions for / })
}

const branchActions = (name: string) =>
  screen.queryByRole('button', { name: `Open branch actions for ${name}` })

/** Archives a branch from its menu by keyboard: the trigger, then the item, hold focus. */
function archiveFromMenu(name: string) {
  const trigger = screen.getByRole('button', { name: `Open branch actions for ${name}` })
  trigger.focus()
  fireEvent.click(trigger)
  const archive = screen.getByRole('button', { name: 'Archive' })
  archive.focus()
  fireEvent.click(archive)
}

beforeEach(() => {
  host(sessionWith([MAIN, FIX, TRY]))
  resetStores(sessionWith([MAIN, FIX, TRY]))
  ipc.listSessionCatalogPage.mockImplementation(async (archived) => ({
    sessions: archived || !hostState.session ? [] : [hostState.session],
  }))
  ipc.archiveSessionBranch.mockReset()
  ipc.renameSessionBranch.mockReset()
  ipc.updateSessionTreeUiState.mockReset()
})

afterEach(async () => {
  for (const answer of unanswered.splice(0)) answer.resolve()
  await settle()
})

describe('focus when an archived branch row leaves at the click', () => {
  it('moves to the next branch’s actions, and stays there when the Host refuses', async () => {
    const answers = answerLater(ipc.archiveSessionBranch)
    await renderSidebar()

    archiveFromMenu('Fix tests')

    expect(branchActions('Fix tests')).toBeNull()
    expect(document.activeElement).toBe(branchActions('Try another'))
    await act(async () => answers[0]?.reject(new Error('Branch is busy.')))
    await settle()
    expect(branchActions('Fix tests')).toBeInTheDocument()
    expect(document.activeElement).toBe(branchActions('Try another'))
  })

  it('moves from the last branch to the one before it', async () => {
    answerLater(ipc.archiveSessionBranch)
    await renderSidebar()

    archiveFromMenu('Try another')

    expect(document.activeElement).toBe(branchActions('Fix tests'))
  })

  it('goes to the Session’s own row when no branch row is left', async () => {
    host(sessionWith([MAIN, FIX]))
    resetStores(sessionWith([MAIN, FIX]))
    answerLater(ipc.archiveSessionBranch)
    await renderSidebar()

    archiveFromMenu('Fix tests')

    expect(branchActions('main')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Work' }))
  })
})
