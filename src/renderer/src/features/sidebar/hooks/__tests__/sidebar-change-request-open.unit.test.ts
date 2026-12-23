import { SessionId } from '@shared/types/brand'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { openSessionChangeRequestInApp } from '../sidebar-change-request-open'

const stores = vi.hoisted(() => {
  const chat: { activeSessionId: string | null; setActiveSession: () => void } = {
    activeSessionId: null,
    setActiveSession: vi.fn(),
  }
  const sessions: {
    draftBranch: { sessionId: string } | null
    clearDraftBranchForSession: () => void
  } = { draftBranch: null, clearDraftBranchForSession: vi.fn() }
  return {
    chat,
    summary: { clearPrompt: vi.fn() },
    sessions,
    coordinator: { claimRoute: vi.fn() },
    ui: { setLastRightSidebarPanel: vi.fn() },
  }
})

vi.mock('@/features/chat/state', () => ({
  useChatStore: { getState: () => stores.chat },
  useBranchSummaryStore: { getState: () => stores.summary },
}))
vi.mock('@/features/sessions/state', () => ({
  useSessionStore: { getState: () => stores.sessions },
}))
vi.mock('@/shared/lib/right-sidebar-coordinator', () => ({
  useRightSidebarCoordinator: { getState: () => stores.coordinator },
}))
vi.mock('@/shell/ui-store', () => ({ useUIStore: { getState: () => stores.ui } }))

const URL = 'https://github.com/OpenWaggle/OpenWaggle/pull/648'
const SESSION = SessionId('session-b')

/** The route search keys these tests read or carry. */
interface RouteSearch {
  readonly branch?: string
  readonly node?: string
  readonly diff?: string
  readonly panel?: string
  readonly filePath?: string
  readonly changeRequestUrl?: string
  readonly changeRequestSessionId?: string
}

interface NavigateCall {
  readonly to: string
  readonly params: { readonly sessionId: string }
  readonly search: (previous: RouteSearch) => RouteSearch
}

function isNavigateCall(value: unknown): value is NavigateCall {
  return (
    typeof value === 'object' &&
    value !== null &&
    'to' in value &&
    'search' in value &&
    typeof value.search === 'function'
  )
}

/** The navigation that opened the inspector: the last one, with a search updater. */
function navigation(navigate: ReturnType<typeof vi.fn>) {
  const options: unknown = navigate.mock.calls.at(-1)?.[0]
  if (!isNavigateCall(options)) throw new Error('Expected a navigation with a search updater')
  return options
}

const PREVIOUS: RouteSearch = {
  branch: 'branch-1',
  node: 'node-1',
  diff: 'staged',
  panel: 'diff',
  filePath: 'src/a.ts',
}

describe('openSessionChangeRequestInApp', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    stores.chat.activeSessionId = 'session-a'
    stores.sessions.draftBranch = null
  })

  it('selects the Session, as its row does, with the request open in the inspector', async () => {
    stores.sessions.draftBranch = { sessionId: 'session-a' }
    const navigate = vi.fn()
    await openSessionChangeRequestInApp(navigate, SESSION, URL)

    // A branch draft or summary prompt in progress is let go, as a row press lets it go.
    expect(stores.summary.clearPrompt).toHaveBeenCalledOnce()
    expect(stores.sessions.clearDraftBranchForSession).toHaveBeenCalledWith('session-a')
    expect(stores.chat.setActiveSession).toHaveBeenCalledWith(SESSION)
    // The inspector is claimed, so it wins over a workspace panel.
    expect(stores.coordinator.claimRoute).toHaveBeenCalledWith('change-request')
    expect(stores.ui.setLastRightSidebarPanel).toHaveBeenCalledWith('change-request')

    // First the Session, as its row opens it; then the inspector on the route that shows it.
    expect(navigate).toHaveBeenCalledTimes(2)
    expect(navigate.mock.calls[0]?.[0]).toEqual({
      to: '/sessions/$sessionId',
      params: { sessionId: 'session-b' },
    })
    const call = navigation(navigate)
    expect(call).toMatchObject({ to: '/sessions/$sessionId', params: { sessionId: 'session-b' } })
    // The branch and node the selected Session's route chose stay; no other panel is carried over.
    expect(call.search(PREVIOUS)).toEqual({
      branch: 'branch-1',
      node: 'node-1',
      panel: 'change-request',
      changeRequestUrl: URL,
      changeRequestSessionId: 'session-b',
    })
  })

  it('opens the inspector in one navigation on the Session already open', async () => {
    stores.chat.activeSessionId = 'session-b'
    stores.sessions.draftBranch = { sessionId: 'session-b' }
    const navigate = vi.fn()
    await openSessionChangeRequestInApp(navigate, SESSION, URL)

    expect(navigate).toHaveBeenCalledOnce()
    expect(stores.summary.clearPrompt).not.toHaveBeenCalled()
    expect(stores.sessions.clearDraftBranchForSession).not.toHaveBeenCalled()
    expect(stores.chat.setActiveSession).not.toHaveBeenCalled()
    expect(navigation(navigate).search(PREVIOUS)).toEqual({
      branch: 'branch-1',
      node: 'node-1',
      panel: 'change-request',
      changeRequestUrl: URL,
      changeRequestSessionId: 'session-b',
    })
  })
})
