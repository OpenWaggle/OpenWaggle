import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  journalLeftAt,
  sessionInWorktree,
} from '../../adapters/__tests__/session-deletion-worktree.test-support'
import { getSessionHostEventRuntime } from '../../session-host/session-host-events'
import {
  acknowledgeKeptWorktreeNotices,
  claimKeptWorktreeNotices,
} from '../../session-host/kept-worktree-notices'
import {
  deleteThroughHost,
  installChatFolderHost,
  recoverPendingDeletions,
} from './chat-folder-host.test-support'

/**
 * #634 through the Session Host: a managed worktree whose project folder no longer exists is kept
 * as it is, its Session is deleted, and the desktop app is told where the folder is, whether it
 * asked for the deletion or the Host finished it at startup before any window connected.
 */

const execFileAsync = promisify(execFile)
const TEST_TIMEOUT_MS = 60_000

const { state } = vi.hoisted(() => ({ state: { userDataDir: '' } }))

vi.mock('electron', () => ({
  app: { getPath: () => state.userDataDir },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value, 'utf8'),
    decryptString: (value: Buffer) => value.toString('utf8'),
  },
}))

const host = installChatFolderHost(state)

async function git(cwd: string, args: readonly string[]) {
  await execFileAsync('git', [...args], { cwd })
}

async function claimThroughHost() {
  const [{ runAppEffect }, { dispatchHostBackedSessionGuiOperation }] = await Promise.all([
    import('../../runtime'),
    import('../host-ui-session-operation-dispatcher'),
  ])
  return runAppEffect(
    dispatchHostBackedSessionGuiOperation('sessions:claim-kept-worktree-notices', []),
  )
}

describe('a worktree Session whose project folder no longer exists', () => {
  let project = ''

  beforeEach(async () => {
    acknowledgeKeptWorktreeNotices(claimKeptWorktreeNotices().claimId ?? '')
    project = path.join(host.root, 'project')
    await execFileAsync('git', ['init', '--quiet', '-b', 'main', project])
    await git(project, ['config', 'user.name', 'Tester'])
    await git(project, ['config', 'user.email', 'tester@example.com'])
    await fs.writeFile(path.join(project, 'seed.txt'), 'seed\n')
    await git(project, ['add', '--all'])
    await git(project, ['commit', '--quiet', '-m', 'first'])
  })

  async function madeWorktree(name: string) {
    const bound = await sessionInWorktree({ project, root: host.root, name, lifecycle: 'ready' })
    await git(project, ['worktree', 'add', '--quiet', '-b', `ow/${name}`, bound.workingPath])
    await fs.writeFile(path.join(bound.workingPath, 'notes.txt'), 'not committed\n')
    return bound
  }

  it(
    'is deleted, and the delete answers where its worktree stayed',
    async () => {
      const bound = await madeWorktree('asked')
      await fs.rm(project, { recursive: true, force: true })

      await expect(deleteThroughHost(bound.sessionId)).resolves.toEqual({
        keptChatFolders: [],
        keptWorktrees: [{ sessionId: bound.sessionId, path: bound.workingPath }],
      })
      await expect(fs.readFile(path.join(bound.workingPath, 'notes.txt'), 'utf8')).resolves.toBe(
        'not committed\n',
      )
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'is named to the first window that connects after startup recovery finished its deletion',
    async () => {
      const bound = await madeWorktree('recovered')
      await journalLeftAt({
        sessionId: bound.sessionId,
        phase: 'durable-delete-complete',
        projectPath: project,
        worktreePath: bound.workingPath,
      })
      await fs.rm(project, { recursive: true, force: true })
      const { eventHub } = getSessionHostEventRuntime()
      const beforeRecovery = eventHub.cursor()

      await recoverPendingDeletions()

      // The Host published it, but no window was subscribed, and a new subscription starts after.
      const published = eventHub.replayAfter(beforeRecovery)
      expect(published.status === 'ready' ? published.events.map((e) => e.payload) : []).toEqual([
        {
          kind: 'session-deletion-kept-worktree',
          deletedSessionId: String(bound.sessionId),
          worktreePath: bound.workingPath,
        },
      ])
      // The window that connects later claims it, once.
      await expect(claimThroughHost()).resolves.toEqual({
        claimId: expect.any(String),
        kept: [{ sessionId: bound.sessionId, path: bound.workingPath }],
      })
      await expect(claimThroughHost()).resolves.toEqual({ claimId: null, kept: [] })
    },
    TEST_TIMEOUT_MS,
  )
})
