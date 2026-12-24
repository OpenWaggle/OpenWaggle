import type {
  WorktreeLaunchEventPayload,
  WorktreeLaunchSnapshot,
} from '@shared/types/background-run'
import { SessionId } from '@shared/types/brand'
import { act, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'
import { useChangeRequestLinkedSessions } from '../change-request-linked-sessions'
import { useRefreshChangeRequest } from '../change-request-refresh'

/* "Open in Changes" follows a Work on this Session's worktree, and Refresh (issue #702). */

type LaunchListener = (payload: WorktreeLaunchEventPayload) => void

const mocks = vi.hoisted(() => ({
  launchListeners: new Set<LaunchListener>(),
  readChangeRequestLinkedSessions: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    readChangeRequestLinkedSessions: mocks.readChangeRequestLinkedSessions,
    onWorktreeLaunch: (listener: LaunchListener) => {
      mocks.launchListeners.add(listener)
      return () => mocks.launchListeners.delete(listener)
    },
    onSessionHostEvent: () => () => undefined,
    onSessionHostResyncRequired: () => () => undefined,
  }),
}))

const URL = 'https://github.com/o/r/pull/12'
const KEY = 'github:github.com/o/r#12'
const OTHER = 'https://github.com/o/r/pull/13'

function linked(onRequestBranch: boolean) {
  const session = {
    sessionId: 'worker',
    title: '#12 Fix',
    projectPath: '/p',
    watching: false,
    archived: false,
    onRequestBranch,
  }
  return { requests: [{ key: KEY, sessions: [session] }] }
}

function launched(sessionId: string, stage: WorktreeLaunchSnapshot['stage'], worktreePath: string) {
  const payload: WorktreeLaunchEventPayload = {
    sessionId: SessionId(sessionId),
    launch: { status: 'running', stage, startedAt: 1, updatedAt: 1, details: [], worktreePath },
  }
  act(() => {
    for (const listener of mocks.launchListeners) listener(payload)
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.launchListeners.clear()
})

describe('Open in Changes', () => {
  it("reads a Session's links again once its worktree exists, once per worktree", async () => {
    mocks.readChangeRequestLinkedSessions
      .mockResolvedValueOnce(linked(false))
      .mockResolvedValue(linked(true))
    const { result } = renderHookWithQueryClient(() => useChangeRequestLinkedSessions([KEY]))
    await waitFor(() => expect(result.current.loaded).toBe(true))

    launched('worker', 'checking-out-files', '/worktrees/fix')
    launched('someone-else', 'worktree-created', '/elsewhere')
    expect(mocks.readChangeRequestLinkedSessions).toHaveBeenCalledTimes(1)

    launched('worker', 'worktree-created', '/worktrees/fix')
    await waitFor(() => expect(result.current.sessionsOf(KEY)[0]?.onRequestBranch).toBe(true))
    launched('worker', 'starting-task', '/worktrees/fix')

    expect(mocks.readChangeRequestLinkedSessions).toHaveBeenCalledTimes(2)
  })

  it('reads again a read still in flight when the worktree comes to be', async () => {
    let answerFirst: (value: unknown) => void = () => undefined
    mocks.readChangeRequestLinkedSessions
      .mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)))
      .mockResolvedValue(linked(true))
    const { result } = renderHookWithQueryClient(() => useChangeRequestLinkedSessions([KEY]))
    await waitFor(() => expect(mocks.readChangeRequestLinkedSessions).toHaveBeenCalledTimes(1))

    // The first read asked Git before the worktree was born, and answers after it.
    launched('worker', 'worktree-created', '/worktrees/fix')
    act(() => answerFirst(linked(false)))

    await waitFor(() => expect(result.current.sessionsOf(KEY)[0]?.onRequestBranch).toBe(true))
    expect(mocks.readChangeRequestLinkedSessions).toHaveBeenCalledTimes(2)
  })

  it('reads again a read in flight that does not show the Session yet', async () => {
    let answerSecond: (value: unknown) => void = () => undefined
    mocks.readChangeRequestLinkedSessions
      .mockResolvedValueOnce({ requests: [] })
      .mockImplementationOnce(() => new Promise((resolve) => (answerSecond = resolve)))
      .mockResolvedValue(linked(true))
    const { result, client } = renderHookWithQueryClient(() =>
      useChangeRequestLinkedSessions([KEY]),
    )
    await waitFor(() => expect(result.current.loaded).toBe(true))
    // Work on this linked the Session: the read that will show it is in flight.
    await act(async () => {
      void client.invalidateQueries()
    })
    await waitFor(() => expect(mocks.readChangeRequestLinkedSessions).toHaveBeenCalledTimes(2))

    launched('worker', 'worktree-created', '/worktrees/fix')
    act(() => answerSecond(linked(false)))

    await waitFor(() => expect(result.current.sessionsOf(KEY)[0]?.onRequestBranch).toBe(true))
    expect(mocks.readChangeRequestLinkedSessions).toHaveBeenCalledTimes(3)
  })

  it("reads the Sessions linking the refreshed request again, and no other request's", async () => {
    mocks.readChangeRequestLinkedSessions.mockResolvedValue(linked(true))
    const { result } = renderHookWithQueryClient(() => ({
      linked: useChangeRequestLinkedSessions([KEY]),
      refresh: useRefreshChangeRequest(),
    }))
    await waitFor(() => expect(result.current.linked.loaded).toBe(true))

    await act(() => result.current.refresh(OTHER))
    expect(mocks.readChangeRequestLinkedSessions).toHaveBeenCalledTimes(1)
    await act(() => result.current.refresh(URL))
    expect(mocks.readChangeRequestLinkedSessions).toHaveBeenCalledTimes(2)
  })
})
