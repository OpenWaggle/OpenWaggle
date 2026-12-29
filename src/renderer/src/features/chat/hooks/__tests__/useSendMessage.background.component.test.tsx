import { SessionId } from '@shared/types/brand'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  isDraftFirstSendLocked,
  lockDraftForFirstSend,
} from '@/features/chat/state/draft-first-send-lock'
import {
  prepareDraftWorktreePlan,
  snapshotDraftWorktreePlan,
  stashDraftWorktreePlan,
} from '@/features/git'
import { useUIStore } from '@/shell/ui-store'
import { createSendHandlers } from '../useSendMessage'
import { buildSessionWorktreePlan } from '../useSendMessage.worktree-plan'

vi.mock('@/features/chat/state/draft-authorization-mode-store', () => ({
  flushDraftAuthorizationModeToSession: vi.fn(async () => undefined),
}))

vi.mock('@/features/project-actions', () => ({
  validateDraftWorkspacePreparation: vi.fn(async () => null),
  selectDraftWorkspacePreparation: vi.fn(async () => undefined),
}))

vi.mock('@/features/desktop-notifications', () => ({
  requestDesktopNotificationPermissionOnce: vi.fn(),
}))

describe('Phase 4 worktree plan carry-changes and background first-send', () => {
  beforeEach(() => {
    prepareDraftWorktreePlan('/repo', null)
    useUIStore.getState().clearToast()
  })

  it('includes carryUncommittedChanges and disables startFromOrigin in SessionWorktreePlan', () => {
    const plan = buildSessionWorktreePlan(
      {
        projectPath: '/repo',
        plan: {
          workspaceKind: 'worktree',
          baseRef: 'main',
          startFromOrigin: true,
          carryUncommittedChanges: true,
        },
      },
      'Carry my local edits into a worktree',
    )

    expect(plan).toEqual({
      workspaceKind: 'worktree',
      baseRef: 'main',
      startFromOrigin: false,
      folderHint: 'Carry my local edits into a worktree',
      carryUncommittedChanges: true,
    })
  })

  it('creates session with activate: false, resets draft plan, and shows toast on background send', async () => {
    stashDraftWorktreePlan('/repo', {
      workspaceKind: 'worktree',
      baseRef: 'main',
      startFromOrigin: true,
      startInBackground: true,
    })
    const createSession = vi.fn(async () => SessionId('session-bg-1'))
    const sendMessageToSession = vi.fn(async () => undefined)
    const handlers = createSendHandlers({
      activeSessionId: null,
      projectPath: '/repo',
      createSession,
      sendMessage: vi.fn(async () => undefined),
      sendMessageToSession,
      sendWaggleMessage: vi.fn(async () => undefined),
      startWaggleCollaboration: vi.fn(),
    })

    await handlers.handleSend({ text: 'Run tests in background', attachments: [] })

    expect(createSession).toHaveBeenCalledWith(
      '/repo',
      {
        workspaceKind: 'worktree',
        baseRef: 'main',
        startFromOrigin: true,
        folderHint: 'Run tests in background',
      },
      undefined,
      { activate: false },
    )
    expect(sendMessageToSession).toHaveBeenCalledWith(
      SessionId('session-bg-1'),
      { text: 'Run tests in background', attachments: [] },
      null,
    )
    expect(snapshotDraftWorktreePlan('/repo')).toBeUndefined()
    expect(useUIStore.getState().toastMessage).toBe('Started session in background')
  })

  it('does not show the background success toast when initial delivery fails', async () => {
    stashDraftWorktreePlan('/repo', {
      workspaceKind: 'worktree',
      baseRef: 'main',
      startFromOrigin: true,
      startInBackground: true,
    })
    const createSession = vi.fn(async () => SessionId('session-bg-fail'))
    const sendMessageToSession = vi.fn(async () => {
      throw new Error('delivery failed')
    })
    const handlers = createSendHandlers({
      activeSessionId: null,
      projectPath: '/repo',
      createSession,
      sendMessage: vi.fn(async () => undefined),
      sendMessageToSession,
      sendWaggleMessage: vi.fn(async () => undefined),
      startWaggleCollaboration: vi.fn(),
    })

    await expect(
      handlers.handleSend({ text: 'Fails on deliver', attachments: [] }),
    ).rejects.toThrow('delivery failed')
    expect(useUIStore.getState().toastMessage).toBeNull()
  })

  it('clears stale startInBackground when a subsequent normal send overwrites the draft plan', () => {
    stashDraftWorktreePlan('/repo', {
      workspaceKind: 'worktree',
      baseRef: 'main',
      startFromOrigin: true,
      startInBackground: true,
    })
    stashDraftWorktreePlan('/repo', {
      workspaceKind: 'worktree',
      baseRef: 'main',
      startFromOrigin: true,
      startInBackground: false,
    })
    expect(snapshotDraftWorktreePlan('/repo')?.plan.startInBackground).toBe(false)
  })

  it('tracks draft first-send lock even when draftSession is null', () => {
    expect(isDraftFirstSendLocked('/repo')).toBe(false)
    const release = lockDraftForFirstSend('/repo')
    expect(isDraftFirstSendLocked('/repo')).toBe(true)
    release()
    expect(isDraftFirstSendLocked('/repo')).toBe(false)
  })
})
