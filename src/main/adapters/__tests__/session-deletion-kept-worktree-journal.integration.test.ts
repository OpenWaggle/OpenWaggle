import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  acknowledgeKeptWorktreeNotices,
  claimKeptWorktreeNotices,
} from '../../session-host/kept-worktree-notices'
import {
  ALL_GONE,
  deleteSession,
  deletionRows,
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

/** A journal step that fails once, as a Host that stops there leaves the deletion. */
const failing = vi.hoisted(() => ({ steps: new Set<string>() }))

vi.mock('../../store/session-details', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../store/session-details')>()
  const failOnce =
    <Args extends unknown[]>(step: string, run: (...args: Args) => Promise<void>) =>
    (...args: Args) => {
      if (!failing.steps.delete(step)) return run(...args)
      return Promise.reject(new Error(`The Host stopped at ${step}.`))
    }
  return {
    ...real,
    markSessionDeletionExternalCleanupComplete: failOnce(
      'external-cleanup',
      real.markSessionDeletionExternalCleanupComplete,
    ),
    markSessionPiFileCleanupComplete: failOnce(
      'pi-file-cleanup',
      real.markSessionPiFileCleanupComplete,
    ),
  }
})

async function git(cwd: string, args: readonly string[]) {
  await execFileAsync('git', [...args], { cwd })
}

async function createProject(project: string) {
  await fs.mkdir(project, { recursive: true })
  await execFileAsync('git', ['init', '--quiet', '-b', 'main', project])
  await git(project, ['config', 'user.name', 'Tester'])
  await git(project, ['config', 'user.email', 'tester@example.com'])
  await fs.writeFile(path.join(project, 'seed.txt'), 'seed\n')
  await git(project, ['add', '--all'])
  await git(project, ['commit', '--quiet', '-m', 'first'])
}

async function madeWorktree(project: string, name: string) {
  const bound = await sessionInWorktree({
    project,
    root: state.userDataDir,
    name,
    lifecycle: 'ready',
  })
  await git(project, ['worktree', 'add', '--quiet', '-b', `ow/${name}`, bound.workingPath])
  await fs.writeFile(path.join(bound.workingPath, 'notes.txt'), 'not committed\n')
  return bound
}

const notes = (worktree: string) => fs.readFile(path.join(worktree, 'notes.txt'), 'utf8')

async function startHost(prefix: string) {
  state.userDataDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), prefix)))
  failing.steps.clear()
  acknowledgeKeptWorktreeNotices(claimKeptWorktreeNotices().claimId ?? '')
  const { resetAppRuntimeForTests } = await import('../../runtime')
  await resetAppRuntimeForTests()
}

async function stopHost(locked?: string) {
  acknowledgeKeptWorktreeNotices(claimKeptWorktreeNotices().claimId ?? '')
  const { resetAppRuntimeForTests } = await import('../../runtime')
  await resetAppRuntimeForTests()
  if (locked) await fs.chmod(locked, 0o700).catch(() => undefined)
  await fs.rm(state.userDataDir, { recursive: true, force: true })
}

/*
 * Review of #634: the kept worktree's path travelled in memory from the step that forgot its
 * Workspace. A deletion that failed or stopped after that step was finished by recovery past it,
 * and nobody was told where the folder is. The journal records it before the Workspace is
 * forgotten.
 */
describe('a kept worktree a deletion stopped after forgetting', () => {
  let project = ''

  beforeEach(async () => {
    await startHost('ow-kept-journal-')
    project = path.join(state.userDataDir, 'project')
    await createProject(project)
  })

  afterEach(() => stopHost())

  it.each([
    // Recovery runs the worktree step again, for a Workspace already forgotten.
    ['before its external cleanup was recorded', 'external-cleanup'],
    // Recovery resumes past the worktree step, at the Pi file cleanup.
    ['in its Pi file cleanup', 'pi-file-cleanup'],
  ])(
    'is named when recovery finishes a deletion that stopped %s',
    async (_when, step) => {
      const bound = await madeWorktree(project, `stopped-${step}`)
      await fs.rm(project, { recursive: true, force: true })
      failing.steps.add(step)

      await expect(deleteSession(bound.sessionId)).rejects.toThrow()
      await expect(deletionRows(bound.sessionId, bound.workspaceId)).resolves.toEqual({
        ...ALL_GONE,
        journal: 1,
      })
      expect(claimKeptWorktreeNotices().kept).toEqual([])

      await recoverPendingDeletions()

      await expect(deletionRows(bound.sessionId, bound.workspaceId)).resolves.toEqual(ALL_GONE)
      await expect(notes(bound.workingPath)).resolves.toBe('not committed\n')
      expect(claimKeptWorktreeNotices().kept).toEqual([
        { sessionId: bound.sessionId, path: bound.workingPath },
      ])
    },
    TEST_TIMEOUT_MS,
  )
})

// Runs on macOS and Linux as a user other than root: Windows has no mode bits to take away, and
// root enters a folder whatever its mode.
describe.skipIf(UNREADABLE)('a worktree Session whose project folder cannot be looked at', () => {
  let locked = ''
  let project = ''

  beforeEach(async () => {
    await startHost('ow-kept-locked-')
    locked = path.join(state.userDataDir, 'locked')
    project = path.join(locked, 'project')
    await createProject(project)
  })

  afterEach(() => stopHost(locked))

  // The folder may be there: only a project folder that is gone lets its Workspace be forgotten.
  it(
    'keeps the Session and its Workspace, and never forgets the worktree',
    async () => {
      const bound = await madeWorktree(project, 'locked')
      await fs.chmod(locked, 0o000)

      await expect(deleteSession(bound.sessionId)).rejects.toThrow()

      await expect(deletionRows(bound.sessionId, bound.workspaceId)).resolves.toMatchObject({
        binding: 1,
        workspace: 1,
      })
      await expect(notes(bound.workingPath)).resolves.toBe('not committed\n')
      expect(claimKeptWorktreeNotices().kept).toEqual([])
    },
    TEST_TIMEOUT_MS,
  )
})
