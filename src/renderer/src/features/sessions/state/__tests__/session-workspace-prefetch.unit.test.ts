import { SessionBranchId, SessionId } from '@shared/types/brand'
import type { SessionWorkspace } from '@shared/types/session'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NEWEST_TRANSCRIPT_WINDOW } from '../../lib/session-workspace-window'
import { useSessionStore } from '../session-store'
import { workspaceRead } from '../session-workspace-prefetch'

const mockApi = vi.hoisted(() => ({ getSessionTree: vi.fn(), getSessionWorkspace: vi.fn() }))

vi.mock('@/shared/lib/ipc', () => ({ api: mockApi }))

/*
 * The workspaces read ahead of an open (#547): at most 8, each standing in for its Session's open
 * for 30 s after it lands, and taken only by that open.
 */

const MAX_PREFETCHED_WORKSPACES = 8
const PREFETCHED_WORKSPACE_TTL_MS = 30_000
const OPENING = { branchId: null, nodeId: null }

/** A workspace whose title says which read it came from. */
function workspace(id: SessionId, title: string) {
  const result: SessionWorkspace = {
    tree: {
      session: { id, title, projectPath: null, createdAt: 1, updatedAt: 2 },
      nodes: [],
      branches: [],
      branchStates: [],
      uiState: null,
    },
    activeBranchId: null,
    activeNodeId: null,
    transcriptPath: [],
  }
  return result
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

function ids(prefix: string, count: number) {
  return Array.from({ length: count }, (_, index) => SessionId(`${prefix}-${index}`))
}

/** Every read the Host answers names the Session it read, as read by an open. */
function answerReads(title = 'read') {
  mockApi.getSessionWorkspace.mockImplementation(async (id: SessionId) => workspace(id, title))
}

async function prefetch(...sessionIds: readonly SessionId[]) {
  for (const id of sessionIds) useSessionStore.getState().prefetchSessionWorkspace(id)
  await vi.advanceTimersByTimeAsync(0)
}

const shownTitle = () => useSessionStore.getState().activeWorkspace?.tree.session.title

describe('Workspaces read ahead of an open', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mockApi.getSessionWorkspace.mockReset()
    useSessionStore.setState({ activeSessionTree: null, activeWorkspace: null, error: null })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('keeps 8, dropping the oldest first', async () => {
    const [oldest = SessionId('none'), second = SessionId('none'), ...rest] = ids(
      'cap',
      MAX_PREFETCHED_WORKSPACES + 1,
    )
    answerReads('read ahead')
    await prefetch(oldest, second, ...rest)
    answerReads('opened')

    await useSessionStore.getState().showSessionWorkspace(oldest, OPENING)
    expect(shownTitle()).toBe('opened')
    await useSessionStore.getState().showSessionWorkspace(second, OPENING)
    expect(shownTitle()).toBe('read ahead')
  })

  it('shares a read still in flight with the open, which reads nothing more', async () => {
    const id = SessionId('in-flight')
    const ahead = deferred<SessionWorkspace>()
    mockApi.getSessionWorkspace.mockReturnValueOnce(ahead.promise)
    await prefetch(id)

    const opened = useSessionStore.getState().showSessionWorkspace(id, OPENING)
    ahead.resolve(workspace(id, 'read ahead'))
    await opened
    await vi.advanceTimersByTimeAsync(0)

    expect(shownTitle()).toBe('read ahead')
    expect(mockApi.getSessionWorkspace).toHaveBeenCalledOnce()
  })

  it('shows one that landed under 30 s ago, then reads what changed since', async () => {
    const id = SessionId('landed')
    answerReads('read ahead')
    await prefetch(id)
    await vi.advanceTimersByTimeAsync(PREFETCHED_WORKSPACE_TTL_MS - 1)
    const revalidation = deferred<SessionWorkspace>()
    mockApi.getSessionWorkspace.mockReturnValueOnce(revalidation.promise)

    await useSessionStore.getState().showSessionWorkspace(id, OPENING)
    await vi.advanceTimersByTimeAsync(0)
    expect(shownTitle()).toBe('read ahead')
    expect(mockApi.getSessionWorkspace).toHaveBeenCalledTimes(2)

    revalidation.resolve(workspace(id, 'revalidated'))
    await vi.advanceTimersByTimeAsync(0)
    expect(shownTitle()).toBe('revalidated')
  })

  it('reads anew for an open 30 s after it landed', async () => {
    const id = SessionId('expired')
    answerReads('read ahead')
    await prefetch(id)
    await vi.advanceTimersByTimeAsync(PREFETCHED_WORKSPACE_TTL_MS)
    answerReads('opened')

    await useSessionStore.getState().showSessionWorkspace(id, OPENING)

    expect(shownTitle()).toBe('opened')
    expect(mockApi.getSessionWorkspace).toHaveBeenCalledTimes(2)
  })

  // An expired one stayed until replaced or taken, and held one of the 8 places meanwhile.
  it('drops one 30 s after it landed, so it no longer holds a place', async () => {
    const fillers = ids('ttl-filler', MAX_PREFETCHED_WORKSPACES)
    const slow = SessionId('ttl-slow')
    const slowRead = deferred<SessionWorkspace>()
    answerReads('read ahead')
    await prefetch(...fillers)
    mockApi.getSessionWorkspace.mockReturnValueOnce(slowRead.promise)
    await prefetch(slow, SessionId('ttl-fast'))
    await vi.advanceTimersByTimeAsync(PREFETCHED_WORKSPACE_TTL_MS / 2)
    slowRead.resolve(workspace(slow, 'read ahead'))
    await vi.advanceTimersByTimeAsync(PREFETCHED_WORKSPACE_TTL_MS / 2)

    // The slow one landed 15 s ago; every other one expired.
    await prefetch(...ids('ttl-later', MAX_PREFETCHED_WORKSPACES - 1))
    answerReads('opened')
    await useSessionStore.getState().showSessionWorkspace(slow, OPENING)

    expect(shownTitle()).toBe('read ahead')
  })

  // A refresh up to 30 s later showed the reply read ahead, older than the Host's. The store only
  // refreshes the view's Session, which never holds a prefetch, so the read is called directly.
  it('is never taken by a read that is not the Session’s open, and is dropped by it', async () => {
    const id = SessionId('refreshed')
    answerReads('read ahead')
    await prefetch(id)
    answerReads('refreshed')

    const refresh = workspaceRead({
      sessionId: id,
      selection: OPENING,
      loaded: null,
      opening: false,
      afterFailure: false,
      target: () => NEWEST_TRANSCRIPT_WINDOW,
    })
    answerReads('opened')
    await useSessionStore.getState().showSessionWorkspace(id, OPENING)

    expect((await refresh.read)?.tree.session.title).toBe('refreshed')
    expect(shownTitle()).toBe('opened')
  })

  // The open of another selection left it behind, and a later read of the opening one showed it.
  it('is dropped once its Session is shown, whichever selection it opens on', async () => {
    const id = SessionId('opened-elsewhere')
    answerReads('read ahead')
    await prefetch(id)
    answerReads('opened')
    await useSessionStore
      .getState()
      .showSessionWorkspace(id, { branchId: SessionBranchId('opened-elsewhere:b'), nodeId: null })
    answerReads('main branch')

    await useSessionStore.getState().showSessionWorkspace(id, OPENING)

    expect(shownTitle()).toBe('main branch')
  })
})
