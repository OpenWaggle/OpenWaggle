import { SessionBranchId, SessionId } from '@shared/types/brand'
import type { SessionWorkspace } from '@shared/types/session'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSessionStore } from '../session-store'

const mockApi = { getSessionWorkspace: vi.fn() }

vi.mock('@/shared/lib/ipc', () => ({
  api: {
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
})
