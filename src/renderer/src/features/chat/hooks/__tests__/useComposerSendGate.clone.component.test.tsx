import type { AgentSendPayload } from '@shared/types/agent'
import type { BackgroundRepositoryCloneSnapshot } from '@shared/types/repository-clone'
import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * The composer waits while its project is a background clone (#702 story 67): a running clone
 * blocks the send with a reason, a failed or cancelled one keeps it blocked, a done one frees it.
 */

const { useSessionContextRowMock, pendingWorktreePlanWriteMock, recentProjects } = vi.hoisted(
  () => ({
    recentProjects: { value: new Array<string>() },
    useSessionContextRowMock: vi.fn(),
    pendingWorktreePlanWriteMock: vi.fn(),
  }),
)

vi.mock('@/features/git', () => ({
  useSessionContextRow: useSessionContextRowMock,
  stashDraftWorktreePlan: vi.fn(),
  pendingWorktreePlanWrite: pendingWorktreePlanWriteMock,
  worktreePlanKey: (input: { sessionId: string | null; projectPath: string | null }) =>
    input.sessionId ?? `draft:${input.projectPath}`,
}))

vi.mock('@/features/settings/state', () => ({
  usePreferencesStore: (selector: (state: unknown) => unknown) =>
    selector({
      settings: {
        projectPath: '/repo',
        recentProjects: recentProjects.value,
        defaultWorkspaceKind: 'worktree',
        newWorktreesStartFromOrigin: true,
      },
    }),
}))

const { useComposerSendGate } = await import('../useComposerSendGate')
const { useProjectCloneStore } = await import('@/features/repository-clone/state')

const PAYLOAD: AgentSendPayload = { text: 'do the thing', attachments: [] }

function cloneOf(phase: BackgroundRepositoryCloneSnapshot['phase']) {
  const snapshot: BackgroundRepositoryCloneSnapshot = {
    cloneId: 'clone-1',
    displayName: 'acme/widgets',
    remoteUrl: 'https://github.com/acme/widgets.git',
    destinationPath: '/repo',
    parentDirectory: '/',
    folderName: 'repo',
    repository: null,
    phase,
    percent: null,
    message: '',
    stalled: false,
    error: null,
    errorCode: null,
    projectPath: phase === 'done' ? '/repo' : null,
    startedAt: 1,
    endedAt: null,
    sequence: 1,
  }
  useProjectCloneStore.getState().upsertSnapshot(snapshot)
}

function renderGate(onSend = vi.fn(async () => {}), onToast = vi.fn()) {
  useSessionContextRowMock.mockReturnValue({
    sendPlan: { kind: 'proceed' },
    workspaceKind: 'worktree',
    baseRef: 'main',
    startFromOrigin: false,
  })
  const rendered = renderHook(() =>
    useComposerSendGate({
      activeSessionId: null,
      session: null,
      isFirstMessage: true,
      onSend,
      onToast,
    }),
  )
  return { ...rendered, onSend, onToast }
}

describe('useComposerSendGate while the project is a background clone', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    pendingWorktreePlanWriteMock.mockReturnValue(undefined)
    recentProjects.value = []
  })

  afterEach(() => {
    useProjectCloneStore.getState().resetForTests()
  })

  it('waits for a running clone and refuses a send with that reason', () => {
    cloneOf('receiving')
    const { result, onSend, onToast } = renderGate()

    expect(result.current.sendBlockedReason).toBe('Waiting for repository clone to finish…')
    expect(result.current.guardedSend(PAYLOAD)).toBe(false)
    expect(onSend).not.toHaveBeenCalled()
    expect(onToast).toHaveBeenCalledWith('Waiting for repository clone to finish…')
  })

  it.each([
    ['failed', 'Repository clone failed. Try again or choose another project.'],
    ['cancelled', 'Repository clone was cancelled. Try again or choose another project.'],
  ] as const)('stays blocked with a reason once the clone %s', (phase, reason) => {
    cloneOf(phase)
    const { result } = renderGate()

    expect(result.current.sendBlockedReason).toBe(reason)
  })

  it('sends again as soon as the clone is done', async () => {
    cloneOf('done')
    const { result, onSend } = renderGate()

    await result.current.guardedSend(PAYLOAD)

    expect(result.current.sendBlockedReason).toBeNull()
    expect(onSend).toHaveBeenCalledOnce()
  })

  it.each(['failed', 'cancelled'] as const)(
    'ignores a %s clone whose folder is already a project',
    (phase) => {
      recentProjects.value = ['/other', '/repo']
      cloneOf(phase)
      const { result } = renderGate()

      expect(result.current.sendBlockedReason).toBeNull()
    },
  )

  it('still waits for a running clone of a folder listed as a project', () => {
    recentProjects.value = ['/repo']
    cloneOf('receiving')
    const { result } = renderGate()

    expect(result.current.sendBlockedReason).toBe('Waiting for repository clone to finish…')
  })
})
