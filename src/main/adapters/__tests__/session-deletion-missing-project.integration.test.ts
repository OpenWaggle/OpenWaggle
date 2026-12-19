import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { turnCheckpointRef } from '@shared/utils/turn-checkpoint-ref'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  acknowledgeKeptWorktreeNotices,
  claimKeptWorktreeNotices,
} from '../../session-host/kept-worktree-notices'
import { createSession } from '../../store/session-details'
import {
  ALL_GONE,
  deleteSession,
  deletionRows,
  journalLeftAt,
  recoverPendingDeletions,
  sessionInWorktree,
} from './session-deletion-worktree.test-support'

const execFileAsync = promisify(execFile)
const TEST_TIMEOUT_MS = 60_000
const UNREADABLE = process.platform === 'win32' || process.getuid?.() === 0

const state = vi.hoisted(() => ({ userDataDir: '' }))

vi.mock('electron', () => ({
  app: { getPath: () => state.userDataDir },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value, 'utf8'),
    decryptString: (value: Buffer) => value.toString('utf8'),
  },
}))

const logged = vi.hoisted(() => {
  const lines: { level: string; message: string; data: unknown }[] = []
  return { lines }
})

vi.mock('../../logger', () => ({
  createLogger: () => ({
    debug: () => undefined,
    info: () => undefined,
    warn: (message: string, data: unknown) => logged.lines.push({ level: 'warn', message, data }),
    error: (message: string, data: unknown) => logged.lines.push({ level: 'error', message, data }),
  }),
}))

async function git(cwd: string, args: readonly string[]) {
  const { stdout } = await execFileAsync('git', [...args], { cwd })
  return stdout.trim()
}

/** Every file under `folder`, `.git` included, with its bytes, for a byte-for-byte comparison. */
async function folderContents(folder: string) {
  const entries = await fs.readdir(folder, { recursive: true, withFileTypes: true })
  const files = entries.filter((entry) => entry.isFile())
  const contents = await Promise.all(
    files.map(async (entry) => {
      const file = path.join(entry.parentPath, entry.name)
      return [path.relative(folder, file), (await fs.readFile(file)).toString('base64')] as const
    }),
  )
  return Object.fromEntries(contents.toSorted(([left], [right]) => left.localeCompare(right)))
}

const errors = () => logged.lines.filter((line) => line.level === 'error')

/*
 * #634: a pending deletion failed at every Host start with "Could not list turn checkpoint refs
 * for Session <id>." and nothing else. Its project folder was gone, so Git never ran there; a
 * managed worktree of such a project then stayed pending forever, as Git could not check it.
 */
describe('deleting a Session whose project folder no longer exists', () => {
  let project = ''

  beforeEach(async () => {
    state.userDataDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-gone-')))
    project = path.join(state.userDataDir, 'project')
    logged.lines.length = 0
    acknowledgeKeptWorktreeNotices(claimKeptWorktreeNotices().claimId ?? '')
    const { resetAppRuntimeForTests } = await import('../../runtime')
    await resetAppRuntimeForTests()
    await execFileAsync('git', ['init', '--quiet', '-b', 'main', project])
    await git(project, ['config', 'user.name', 'Tester'])
    await git(project, ['config', 'user.email', 'tester@example.com'])
    await fs.writeFile(path.join(project, 'seed.txt'), 'seed\n')
    await git(project, ['add', '--all'])
    await git(project, ['commit', '--quiet', '-m', 'first'])
  })

  afterEach(async () => {
    acknowledgeKeptWorktreeNotices(claimKeptWorktreeNotices().claimId ?? '')
    const { resetAppRuntimeForTests } = await import('../../runtime')
    await resetAppRuntimeForTests()
    await fs.chmod(project, 0o700).catch(() => undefined)
    await fs.rm(state.userDataDir, { recursive: true, force: true })
  })

  async function localSessionWithCheckpoint(name: string) {
    const session = await createSession({ projectPath: project, piSessionId: name })
    const head = await git(project, ['rev-parse', 'HEAD'])
    await git(project, ['update-ref', turnCheckpointRef(String(session.id), 'turn-1'), head])
    return session.id
  }

  /** A Session in a made worktree with work Git does not have: an edit and an untracked file. */
  async function sessionInMadeWorktree(name: string) {
    const bound = await sessionInWorktree({
      project,
      root: state.userDataDir,
      name,
      lifecycle: 'ready',
    })
    await git(project, ['worktree', 'add', '--quiet', '-b', `ow/${name}`, bound.workingPath])
    await fs.writeFile(path.join(bound.workingPath, 'seed.txt'), 'edited\n')
    await fs.writeFile(path.join(bound.workingPath, 'notes.txt'), 'not committed\n')
    return bound
  }

  it(
    'deletes a Session of the project checkout',
    async () => {
      const sessionId = await localSessionWithCheckpoint('local')
      await fs.rm(project, { recursive: true, force: true })

      await expect(deleteSession(sessionId)).resolves.toEqual({
        keptChatFolderPath: null,
        keptWorktreePath: null,
      })

      await expect(deletionRows(sessionId, 'none')).resolves.toEqual(ALL_GONE)
      expect(errors()).toEqual([])
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'finishes the deletion a Host stopped in, at its next start',
    async () => {
      const sessionId = await localSessionWithCheckpoint('stopped')
      await journalLeftAt({
        sessionId,
        phase: 'durable-delete-complete',
        projectPath: project,
        worktreePath: null,
      })
      await fs.rm(project, { recursive: true, force: true })

      await recoverPendingDeletions()

      await expect(deletionRows(sessionId, 'none')).resolves.toEqual(ALL_GONE)
      expect(errors()).toEqual([])
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'finishes deleting a worktree Session, keeps its worktree as it was, and names it',
    async () => {
      const bound = await sessionInMadeWorktree('kept')
      const before = await folderContents(bound.workingPath)
      await fs.rm(project, { recursive: true, force: true })

      await expect(deleteSession(bound.sessionId)).resolves.toEqual({
        keptChatFolderPath: null,
        keptWorktreePath: bound.workingPath,
      })

      // The Session and its Workspace are forgotten; the folder is untouched.
      await expect(deletionRows(bound.sessionId, bound.workspaceId)).resolves.toEqual(ALL_GONE)
      await expect(folderContents(bound.workingPath)).resolves.toEqual(before)
      expect(errors()).toEqual([])
      // A window that asked for the deletion names the folder itself; nothing is held for later.
      expect(claimKeptWorktreeNotices().kept).toEqual([])
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'holds the worktree that startup recovery kept for a window that connects later',
    async () => {
      const bound = await sessionInMadeWorktree('recovered')
      await journalLeftAt({
        sessionId: bound.sessionId,
        phase: 'checkpoint-ref-cleanup-pending',
        projectPath: project,
        worktreePath: bound.workingPath,
      })
      const before = await folderContents(bound.workingPath)
      await fs.rm(project, { recursive: true, force: true })

      await recoverPendingDeletions()

      await expect(deletionRows(bound.sessionId, bound.workspaceId)).resolves.toEqual(ALL_GONE)
      await expect(folderContents(bound.workingPath)).resolves.toEqual(before)
      expect(errors()).toEqual([])
      expect(claimKeptWorktreeNotices().kept).toEqual([
        { sessionId: bound.sessionId, path: bound.workingPath },
      ])
      // Claimed once: another window does not announce it again.
      expect(claimKeptWorktreeNotices().kept).toEqual([])
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'does not name a worktree folder that went with the project',
    async () => {
      const bound = await sessionInMadeWorktree('both-gone')
      await fs.rm(project, { recursive: true, force: true })
      await fs.rm(bound.workingPath, { recursive: true, force: true })

      await expect(deleteSession(bound.sessionId)).resolves.toEqual({
        keptChatFolderPath: null,
        keptWorktreePath: null,
      })
      await expect(deletionRows(bound.sessionId, bound.workspaceId)).resolves.toEqual(ALL_GONE)
    },
    TEST_TIMEOUT_MS,
  )
})

// Runs on macOS and Linux as a user other than root: Windows has no mode bits to take away, and
// root enters a folder whatever its mode.
describe.skipIf(UNREADABLE)('deleting a Session whose project folder Git cannot enter', () => {
  let project = ''

  beforeEach(async () => {
    state.userDataDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-shut-')))
    project = path.join(state.userDataDir, 'project')
    logged.lines.length = 0
    const { resetAppRuntimeForTests } = await import('../../runtime')
    await resetAppRuntimeForTests()
    await execFileAsync('git', ['init', '--quiet', '-b', 'main', project])
  })

  afterEach(async () => {
    const { resetAppRuntimeForTests } = await import('../../runtime')
    await resetAppRuntimeForTests()
    await fs.chmod(project, 0o700).catch(() => undefined)
    await fs.rm(state.userDataDir, { recursive: true, force: true })
  })

  it(
    'keeps the cleanup pending, and says why and where it stopped',
    async () => {
      const session = await createSession({ projectPath: project, piSessionId: 'shut' })
      await fs.chmod(project, 0o000)

      await expect(deleteSession(session.id)).rejects.toMatchObject({
        cause: {
          message: `Could not list turn checkpoint refs for Session ${String(session.id)}: Git could not run (EACCES).`,
        },
      })
      // The durable delete committed: the Session is gone, its cleanup is still journaled.
      await expect(deletionRows(session.id, 'none')).resolves.toEqual({ ...ALL_GONE, journal: 1 })

      await recoverPendingDeletions()

      expect(errors()).toEqual([
        {
          level: 'error',
          message:
            'Pending Session deletion cleanup failed; the Session is already deleted, and its cleanup is tried again at the next start.',
          data: {
            error: `Error: Could not list turn checkpoint refs for Session ${String(session.id)}: Git could not run (EACCES).`,
            sessionId: String(session.id),
            phase: 'durable-delete-complete',
          },
        },
      ])
      await expect(deletionRows(session.id, 'none')).resolves.toEqual({ ...ALL_GONE, journal: 1 })

      // Once Git can run there again, the next start finishes it.
      await fs.chmod(project, 0o700)
      await recoverPendingDeletions()
      await expect(deletionRows(session.id, 'none')).resolves.toEqual(ALL_GONE)
    },
    TEST_TIMEOUT_MS,
  )
})
