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

function openBranchMenu(name: string) {
  fireEvent.click(screen.getByRole('button', { name: `Open branch actions for ${name}` }))
}

function branchRow(name: string) {
  return screen.queryByRole('button', { name })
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

describe('archiving a branch from the sidebar', () => {
  it('takes it away at the click and keeps it away through a read that started before', async () => {
    const answers = answerLater(ipc.archiveSessionBranch)
    await renderSidebar()

    expect(screen.getAllByTitle(/3 conversation branches/).length).toBeGreaterThan(0)

    openBranchMenu('Fix tests')
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }))

    // The row's own count follows its rows.
    expect(screen.queryAllByTitle(/3 conversation branches/)).toHaveLength(0)
    expect(screen.getAllByTitle(/2 conversation branches/).length).toBeGreaterThan(0)
    expect(branchRow('Fix tests')).not.toBeInTheDocument()
    expect(branchRow('Try another')).toBeInTheDocument()
    // A catalog read from before the Host committed lands.
    await act(() => useSessionStore.getState().loadSessions())
    expect(branchRow('Fix tests')).not.toBeInTheDocument()

    host(sessionWith([MAIN, { ...FIX, archived: true }, TRY]))
    await act(async () => answers[0]?.resolve())
    await settle()
    expect(branchRow('Fix tests')).not.toBeInTheDocument()
    expect(useUIStore.getState().toastMessage).toBeNull()
  })

  it('brings back only the refused branch, with the reason', async () => {
    const answers = answerLater(ipc.archiveSessionBranch)
    await renderSidebar()

    openBranchMenu('Fix tests')
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }))
    openBranchMenu('Try another')
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }))
    expect(branchRow('Fix tests')).not.toBeInTheDocument()
    expect(branchRow('Try another')).not.toBeInTheDocument()

    await act(async () => answers[0]?.reject(new Error('Branch is busy.')))
    await settle()

    expect(useUIStore.getState().toastMessage).toBe('Failed to archive branch: Branch is busy.')
    expect(branchRow('Fix tests')).toBeInTheDocument()
    expect(branchRow('Try another')).not.toBeInTheDocument()
  })
})

describe('renaming a branch from the sidebar', () => {
  function rename(from: string, to: string) {
    openBranchMenu(from)
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }))
    const input = screen.getByDisplayValue(from)
    fireEvent.change(input, { target: { value: to } })
    fireEvent.keyDown(input, { key: 'Enter' })
  }

  it('shows the new name at the click, and the last of two quick renames at the end', async () => {
    const answers = answerLater(ipc.renameSessionBranch)
    await renderSidebar()

    rename('Fix tests', 'Fixed')
    expect(branchRow('Fixed')).toBeInTheDocument()
    rename('Fixed', 'Fixed for good')
    expect(branchRow('Fixed for good')).toBeInTheDocument()
    // One after another: the second goes once the first is answered.
    expect(ipc.renameSessionBranch).toHaveBeenCalledTimes(1)

    host(sessionWith([MAIN, { ...FIX, name: 'Fixed' }, TRY]))
    await act(async () => answers[0]?.resolve())
    await settle()
    expect(branchRow('Fixed for good')).toBeInTheDocument()
    expect(ipc.renameSessionBranch).toHaveBeenLastCalledWith(SESSION, FIX.id, 'Fixed for good')

    host(sessionWith([MAIN, { ...FIX, name: 'Fixed for good' }, TRY]))
    await act(async () => answers[1]?.resolve())
    await settle()
    expect(branchRow('Fixed for good')).toBeInTheDocument()
  })

  it('puts the name back with the reason when the Host refuses', async () => {
    const answers = answerLater(ipc.renameSessionBranch)
    await renderSidebar()

    rename('Fix tests', 'Fixed')
    expect(branchRow('Fixed')).toBeInTheDocument()
    await act(async () => answers[0]?.reject(new Error('Name taken.')))
    await settle()

    expect(useUIStore.getState().toastMessage).toBe('Failed to rename branch: Name taken.')
    expect(branchRow('Fix tests')).toBeInTheDocument()
    expect(branchRow('Fixed')).not.toBeInTheDocument()
  })
})

describe('collapsing branch rows', () => {
  it('collapses at the click and ends at the last toggle, sent in order', async () => {
    const answers = answerLater(ipc.updateSessionTreeUiState)
    await renderSidebar()

    fireEvent.click(screen.getByRole('button', { name: 'Collapse branches' }))
    expect(branchRow('Fix tests')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Expand branches' }))
    expect(branchRow('Fix tests')).toBeInTheDocument()
    expect(ipc.updateSessionTreeUiState).toHaveBeenCalledTimes(1)

    host(sessionWith([MAIN, FIX, TRY], true))
    await act(async () => answers[0]?.resolve())
    await settle()
    // The Host has the first toggle; the second is still shown.
    expect(branchRow('Fix tests')).toBeInTheDocument()
    expect(ipc.updateSessionTreeUiState).toHaveBeenLastCalledWith(SESSION, {
      branchesSidebarCollapsed: false,
    })

    host(sessionWith([MAIN, FIX, TRY], false))
    await act(async () => answers[1]?.resolve())
    await settle()
    expect(branchRow('Fix tests')).toBeInTheDocument()
  })

  it('opens the rows again with the reason when the Host refuses', async () => {
    const answers = answerLater(ipc.updateSessionTreeUiState)
    await renderSidebar()

    fireEvent.click(screen.getByRole('button', { name: 'Collapse branches' }))
    expect(branchRow('Fix tests')).not.toBeInTheDocument()
    await act(async () => answers[0]?.reject(new Error('Host unavailable.')))
    await settle()

    expect(useUIStore.getState().toastMessage).toBe(
      'Failed to update branch list: Host unavailable.',
    )
    expect(branchRow('Fix tests')).toBeInTheDocument()
  })
})
