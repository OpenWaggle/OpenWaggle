import { SessionId } from '@shared/types/brand'
import type { WorkspaceKind } from '@shared/types/git'
import type { SessionDetail } from '@shared/types/session'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  requireSessionProjectPath,
  resolveSessionWorkingPath,
  sessionRootPath,
  sessionWorkingFolderMissing,
} from '../session-manager'
import { answerExistsInEachTest } from '../../../../test-support/platform-file-system'

/** Whether the folders a Session works in are there. */
const folderIsThere = vi.fn((_path: string) => true)
answerExistsInEachTest(folderIsThere)

function session(
  projectPath: string | null,
  extra: {
    workspaceKind?: WorkspaceKind
    worktreePath?: string | null
    chatFolderPath?: string
  } = {},
) {
  return {
    id: SessionId('session-1'),
    title: 'Session',
    projectPath,
    messages: [],
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  } satisfies SessionDetail
}

describe('Pi session manager helpers', () => {
  beforeEach(() => {
    folderIsThere.mockReset()
    folderIsThere.mockReturnValue(true)
  })

  it('requires a concrete project path before creating Pi sessions', async () => {
    expect(await resolveSessionWorkingPath(session('/repo'))).toBe('/repo')
    await expect(resolveSessionWorkingPath(session(null))).rejects.toThrow(
      'No project path set on the session - cannot run Pi agent',
    )
  })

  it('uses the opened checkout for local-mode sessions (default)', async () => {
    expect(await resolveSessionWorkingPath(session('/repo', { workspaceKind: 'local' }))).toBe(
      '/repo',
    )
    expect(await resolveSessionWorkingPath(session('/repo', { worktreePath: '/wt/x' }))).toBe(
      '/repo',
    )
  })

  it('uses the Session worktree path for worktree-mode sessions when it exists', async () => {
    expect(
      await resolveSessionWorkingPath(
        session('/repo', { workspaceKind: 'worktree', worktreePath: '/wt/x' }),
      ),
    ).toBe('/wt/x')
  })

  /**
   * The fallback this replaces was silent, and its effect was to hand the Pi agent the
   * user's own checkout as its working directory — deleting the isolation that worktree
   * mode exists to provide, with nothing in the UI saying so. It must never resolve to
   * the opened checkout for a worktree-mode session whose worktree is gone.
   */
  it('refuses rather than silently using the checkout when the worktree is gone', async () => {
    folderIsThere.mockReturnValue(false)
    const vanished = session('/repo', { workspaceKind: 'worktree', worktreePath: '/wt/gone' })

    await expect(resolveSessionWorkingPath(vanished)).rejects.toThrow(/no longer exists/)
  })

  /*
   * Worktree birth creates the worktree FROM the primary checkout, so it must never be
   * handed a worktree path. These were one function until the primary-path caller was
   * found to be relying on call ordering to get the checkout back.
   */
  it('requireSessionProjectPath returns the checkout even for a live worktree session', async () => {
    folderIsThere.mockReturnValue(true)
    const worktreeSession = session('/repo', {
      workspaceKind: 'worktree',
      worktreePath: '/wt/x',
    })

    expect(requireSessionProjectPath(worktreeSession)).toBe('/repo')
    expect(await resolveSessionWorkingPath(worktreeSession)).toBe('/wt/x')
  })

  it('roots and runs a Chat in its Chat folder (ADR 0076)', async () => {
    const chat = session(null, { chatFolderPath: '/home/.openwaggle/chats/a' })
    expect(sessionRootPath(chat)).toBe('/home/.openwaggle/chats/a')
    expect(await resolveSessionWorkingPath(chat)).toBe('/home/.openwaggle/chats/a')
    expect(sessionRootPath(session('/repo', { worktreePath: '/wt/x' }))).toBe('/repo')
  })

  it('refuses a Chat whose folder is gone rather than running somewhere else', async () => {
    folderIsThere.mockReturnValue(false)
    await expect(
      resolveSessionWorkingPath(session(null, { chatFolderPath: '/home/.openwaggle/chats/a' })),
    ).rejects.toThrow('The Chat folder /home/.openwaggle/chats/a is missing.')
  })

  // QA round 20: a read in a folder that is gone is answered as unknown, not refused.
  it('tells a Session whose worktree or Chat folder is gone, where its working path would refuse', async () => {
    const worktree = session('/repo', { workspaceKind: 'worktree', worktreePath: '/wt/gone' })
    const chat = session(null, { chatFolderPath: '/home/.openwaggle/chats/a' })
    folderIsThere.mockReturnValue(false)
    expect(await Promise.all([worktree, chat].map(sessionWorkingFolderMissing))).toEqual([
      true,
      true,
    ])
    // The opened checkout and a worktree not made yet are not this Session's to lose.
    expect(await sessionWorkingFolderMissing(session('/repo'))).toBe(false)
    expect(await sessionWorkingFolderMissing(session('/repo', { workspaceKind: 'worktree' }))).toBe(
      false,
    )
    folderIsThere.mockReturnValue(true)
    expect(await Promise.all([worktree, chat].map(sessionWorkingFolderMissing))).toEqual([
      false,
      false,
    ])
  })

  it('requireSessionProjectPath still rejects a session with no project', async () => {
    expect(() => requireSessionProjectPath(session(null))).toThrow(
      'No project path set on the session - cannot run Pi agent',
    )
  })
})
