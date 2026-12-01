import { SessionBranchId, SessionId, SessionNodeId } from '@shared/types/brand'
import type { SessionTranscriptEntry, SessionWorkspace } from '@shared/types/session'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSessionStore } from '../session-store'

const mockApi = { getSessionTree: vi.fn(), getSessionWorkspace: vi.fn() }

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    getSessionTree: (...args: unknown[]) => mockApi.getSessionTree(...args),
    getSessionWorkspace: (...args: unknown[]) => mockApi.getSessionWorkspace(...args),
  },
}))

function workspace(id: string) {
  const sessionId = SessionId(id)
  const result: SessionWorkspace = {
    tree: {
      session: { id: sessionId, title: 'S', projectPath: null, createdAt: 1, updatedAt: 2 },
      nodes: [],
      branches: [
        {
          id: SessionBranchId(`${id}:main`),
          sessionId,
          sourceNodeId: null,
          headNodeId: null,
          name: 'main',
          isMain: true,
          createdAt: 1,
          updatedAt: 2,
        },
      ],
      branchStates: [],
      uiState: null,
    },
    activeBranchId: null,
    activeNodeId: null,
    transcriptPath: [],
  }
  return result
}

const initialSessions = useSessionStore.getInitialState()

beforeEach(() => {
  mockApi.getSessionTree.mockReset()
  mockApi.getSessionWorkspace.mockReset()
})

afterEach(() => {
  useSessionStore.setState(initialSessions, true)
})

// Issue 547: a view of the routed Session says why it has no workspace, never loading forever.
describe('workspaceReadFailure', () => {
  it('records a Session the Host does not know as not found', async () => {
    mockApi.getSessionWorkspace.mockResolvedValue(null)

    await useSessionStore.getState().refreshSessionWorkspace(SessionId('gone'))

    expect(useSessionStore.getState().activeWorkspace).toBeNull()
    expect(useSessionStore.getState().workspaceReadFailure).toEqual({
      sessionId: SessionId('gone'),
      message: 'Session not found',
    })
  })

  it("clears a Session's failure when a new read for it starts, not when it lands", async () => {
    const sessionA = SessionId('failed-then-retried')
    mockApi.getSessionWorkspace.mockRejectedValueOnce(new Error('Host unavailable'))
    await useSessionStore.getState().refreshSessionWorkspace(sessionA)
    expect(useSessionStore.getState().workspaceReadFailure?.message).toBe('Host unavailable')

    let land: (value: SessionWorkspace) => void = () => undefined
    mockApi.getSessionWorkspace.mockReturnValueOnce(
      new Promise<SessionWorkspace>((resolve) => {
        land = resolve
      }),
    )
    const read = useSessionStore.getState().refreshSessionWorkspace(sessionA)

    // The read is in flight: the old error no longer stands for this Session.
    expect(useSessionStore.getState().workspaceReadFailure).toBeNull()

    land(workspace(String(sessionA)))
    await read
    expect(useSessionStore.getState().activeWorkspace?.tree.session.id).toBe(sessionA)
  })

  it("keeps another Session's failure while a read starts", async () => {
    mockApi.getSessionWorkspace.mockRejectedValueOnce(new Error('Host unavailable'))
    await useSessionStore.getState().refreshSessionWorkspace(SessionId('failed'))

    mockApi.getSessionWorkspace.mockReturnValueOnce(new Promise(() => undefined))
    void useSessionStore.getState().refreshSessionWorkspace(SessionId('other'))

    expect(useSessionStore.getState().workspaceReadFailure?.sessionId).toBe(SessionId('failed'))
  })

  it('records the reason of a rejected read, without the IPC transport prefix', async () => {
    mockApi.getSessionWorkspace.mockRejectedValue(
      new Error("Error invoking remote method 'sessions:workspace': Error: database is locked"),
    )

    await useSessionStore.getState().refreshSessionWorkspace(SessionId('rejected'))

    expect(useSessionStore.getState().workspaceReadFailure).toEqual({
      sessionId: SessionId('rejected'),
      message: 'database is locked',
    })
  })

  it('records no failure for a read a later read superseded', async () => {
    let fail: (reason: Error) => void = () => undefined
    mockApi.getSessionWorkspace.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        fail = reject
      }),
    )
    const first = useSessionStore.getState().refreshSessionWorkspace(SessionId('superseded'))
    mockApi.getSessionWorkspace.mockResolvedValueOnce(workspace('current'))
    await useSessionStore.getState().refreshSessionWorkspace(SessionId('current'))

    fail(new Error('Host unavailable'))
    await first

    expect(useSessionStore.getState().workspaceReadFailure).toBeNull()
    expect(useSessionStore.getState().activeWorkspace?.tree.session.id).toBe(SessionId('current'))
  })

  // A tree refresh (a Host event) after a failed read reads the workspace again, so the Session
  // Tree recovers rather than keeping the failure for the whole visit.
  it.each([
    {
      name: 'a rejected read',
      fail: () => mockApi.getSessionWorkspace.mockRejectedValueOnce(new Error('Host unavailable')),
    },
    {
      name: 'a read that found no Session',
      fail: () => mockApi.getSessionWorkspace.mockResolvedValueOnce(null),
    },
  ])('recovers from $name on a tree refresh', async ({ fail }) => {
    const sessionId = SessionId('recovers')
    fail()
    await useSessionStore.getState().refreshSessionWorkspace(sessionId)
    expect(useSessionStore.getState().workspaceReadFailure?.sessionId).toBe(sessionId)

    mockApi.getSessionWorkspace.mockResolvedValueOnce(workspace(String(sessionId)))
    mockApi.getSessionTree.mockResolvedValue(workspace(String(sessionId)).tree)
    await useSessionStore.getState().refreshSessionTree(sessionId)

    expect(useSessionStore.getState().workspaceReadFailure).toBeNull()
    expect(useSessionStore.getState().activeWorkspace?.tree.session.id).toBe(sessionId)
  })

  it('retries a failed read with the selection it asked for', async () => {
    const sessionId = SessionId('selected-node')
    const selection = { nodeId: SessionNodeId('node-x') }
    mockApi.getSessionWorkspace.mockRejectedValueOnce(new Error('Host unavailable'))
    await useSessionStore.getState().refreshSessionWorkspace(sessionId, selection)

    // Retry, like a Host event, refreshes the tree: after a failure that reads the workspace again.
    mockApi.getSessionWorkspace.mockResolvedValueOnce(workspace(String(sessionId)))
    await useSessionStore.getState().refreshSessionTree(sessionId)

    expect(mockApi.getSessionWorkspace).toHaveBeenCalledTimes(2)
    expect(mockApi.getSessionWorkspace.mock.calls[1]?.slice(0, 2)).toEqual([sessionId, selection])
    expect(useSessionStore.getState().workspaceReadFailure).toBeNull()
  })

  it('reads only the tree of a Session left for a new chat, never its workspace', async () => {
    const sessionId = SessionId('left-for-new-chat')
    mockApi.getSessionWorkspace.mockResolvedValueOnce(workspace(String(sessionId)))
    await useSessionStore.getState().refreshSessionWorkspace(sessionId)
    await useSessionStore.getState().refreshSessionWorkspace(null)

    // A rename or pin of the closed Session refreshes its tree while the new chat is shown.
    mockApi.getSessionTree.mockResolvedValue(workspace(String(sessionId)).tree)
    await useSessionStore.getState().refreshSessionTree(sessionId)

    expect(mockApi.getSessionWorkspace).toHaveBeenCalledTimes(1)
    expect(useSessionStore.getState().activeWorkspace).toBeNull()
  })

  it('says a transcript window it could not restore, not a missing Session', async () => {
    const sessionId = SessionId('unrestorable')
    const omitted: SessionWorkspace = {
      ...workspace(String(sessionId)),
      transcriptPath: [
        {
          node: fromPartial<SessionTranscriptEntry['node']>({
            id: SessionNodeId('held-elsewhere'),
          }),
          isActive: true,
          contentOmitted: true,
        },
      ],
    }
    mockApi.getSessionWorkspace.mockResolvedValue(omitted)

    await useSessionStore.getState().refreshSessionWorkspace(sessionId)

    expect(useSessionStore.getState().activeWorkspace).toBeNull()
    expect(useSessionStore.getState().workspaceReadFailure).toEqual({
      sessionId,
      message: 'Could not restore the transcript window',
    })
  })

  // A failure recovers only the view that still reads that Session; a Session it has left keeps
  // the tree-only read, which never replaces the shown workspace.
  it('reads only the tree of a failed Session after a new chat starts', async () => {
    const sessionA = SessionId('failed-before-new-chat')
    mockApi.getSessionWorkspace.mockRejectedValueOnce(new Error('Host unavailable'))
    await useSessionStore.getState().refreshSessionWorkspace(sessionA)
    await useSessionStore.getState().refreshSessionWorkspace(null)
    expect(useSessionStore.getState().workspaceReadFailure).toBeNull()

    // A sidebar rename or pin of A refreshes its tree while the new chat is shown.
    mockApi.getSessionTree.mockResolvedValue(workspace(String(sessionA)).tree)
    await useSessionStore.getState().refreshSessionTree(sessionA)

    expect(mockApi.getSessionWorkspace).toHaveBeenCalledTimes(1)
    expect(useSessionStore.getState().activeWorkspace).toBeNull()
  })

  it("never drops the routed Session's read for a tree refresh of a failed Session it left", async () => {
    const sessionA = SessionId('failed-then-left')
    const sessionB = SessionId('routed-after-failure')
    mockApi.getSessionWorkspace.mockRejectedValueOnce(new Error('Host unavailable'))
    await useSessionStore.getState().refreshSessionWorkspace(sessionA)

    let landB: (value: SessionWorkspace) => void = () => undefined
    mockApi.getSessionWorkspace.mockReturnValueOnce(
      new Promise<SessionWorkspace>((resolve) => {
        landB = resolve
      }),
    )
    const readB = useSessionStore.getState().refreshSessionWorkspace(sessionB)
    mockApi.getSessionTree.mockResolvedValue(workspace(String(sessionA)).tree)
    mockApi.getSessionWorkspace.mockResolvedValue(workspace(String(sessionA)))
    const treeA = useSessionStore.getState().refreshSessionTree(sessionA)

    landB(workspace(String(sessionB)))
    await Promise.all([readB, treeA])

    expect(useSessionStore.getState().activeWorkspace?.tree.session.id).toBe(sessionB)
    expect(mockApi.getSessionWorkspace).toHaveBeenCalledTimes(2)
  })
})
