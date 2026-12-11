import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { revertAllGitChanges, stageAllGitChanges } from '../../services/git/working-tree-service'
import { captureWorktreeSnapshotForTests, turnDiffForTests } from '../pi/agent-kernel/turn-capture'
import {
  createHandoffRepository,
  git,
  REAL_GIT_TEST_TIMEOUT_MS,
  statusOf,
} from './workspace-handoff-git.test-support'

/*
 * Four variables change how Git reads every path it is given: GIT_LITERAL_PATHSPECS takes each
 * as a file's name, GIT_GLOB_PATHSPECS and GIT_NOGLOB_PATHSPECS decide for all of them whether
 * `*` is a pattern, and GIT_ICASE_PATHSPECS matches them whatever their case. OpenWaggle names
 * the whole tree as ":/" and leaves folders out with ":(exclude,literal)". Inherited from the
 * shell the app was started from, the first made ":/" a file that does not exist: every Turn's
 * diff was empty, and Stage all and Revert all acted on nothing.
 */
describe.each([
  'GIT_LITERAL_PATHSPECS',
  'GIT_GLOB_PATHSPECS',
  'GIT_NOGLOB_PATHSPECS',
  'GIT_ICASE_PATHSPECS',
])('Git children of an app started with %s=1', (variable) => {
  let temporaryRoot = ''
  let repository = ''

  /** `src/e.txt` is edited, and `new.txt` and `scratch/own.txt` are new. */
  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    await fs.writeFile(path.join(repository, 'src', 'e.txt'), 'edited\n')
    await fs.writeFile(path.join(repository, 'new.txt'), 'new\n')
    await fs.mkdir(path.join(repository, 'scratch'))
    await fs.writeFile(path.join(repository, 'scratch', 'own.txt'), 'own\n')
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /** Runs `work` as the app would under the variable; the test's own Git runs without it. */
  async function underTheVariable<Result>(work: () => Promise<Result>) {
    vi.stubEnv(variable, '1')
    try {
      return await work()
    } finally {
      vi.unstubAllEnvs()
    }
  }

  it(
    'shows a Turn’s changes in its diff, without the folders it leaves out',
    async () => {
      const diff = await underTheVariable(async () => {
        const snapshot = await captureWorktreeSnapshotForTests(repository)
        // The Turn leaves out the folder of this file, as it does for its own Pi session file.
        return turnDiffForTests(repository, null, snapshot, [
          path.join(repository, 'scratch', 'own.txt'),
        ])
      })

      expect(diff).toContain('+edited')
      expect(diff).toContain('new.txt')
      expect(diff).not.toContain('own.txt')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'stages every change with Stage all',
    async () => {
      const staged = await underTheVariable(() => stageAllGitChanges(repository))

      expect(staged).toMatchObject({ ok: true })
      await expect(statusOf(repository)).resolves.toBe(
        'A  new.txt\nA  scratch/own.txt\nM  src/e.txt',
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'restores the edited file and removes the new ones with Revert all',
    async () => {
      const reverted = await underTheVariable(() => revertAllGitChanges(repository, false))

      expect(reverted).toMatchObject({ ok: true })
      await expect(statusOf(repository)).resolves.toBe('')
      await expect(fs.access(path.join(repository, 'new.txt'))).rejects.toThrow()
      await expect(git(repository, ['ls-files', '--others'])).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
