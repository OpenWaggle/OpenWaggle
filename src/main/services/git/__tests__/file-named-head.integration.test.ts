import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { countUnpublishedCommits } from '../../../adapters/git/worktree-usage-git'
import {
  createHandoffRepository,
  git,
  gitAsTester,
  REAL_GIT_TEST_TIMEOUT_MS,
} from '../../../adapters/__tests__/workspace-handoff-git.test-support'
import { getGitStatus, getGitDiff } from '../status-service'
import { getWorkingTreeDiff } from '../working-tree-diff'
import { revertAllGitChanges } from '../working-tree-service'
import { repositoryStatus } from './repository-status.test-support'

/*
 * Review round 8 of #610 (A, HD1). A repository may track a file named HEAD at its top. Git
 * reads a bare `HEAD` there as both a revision and a path and refuses ("ambiguous argument"), so
 * Status lost its line counts, the Changes panel its tracked rows, and Settings > Worktrees its
 * count of unpublished commits. Every revision a command takes before paths now ends with `--`.
 */
describe('a repository that tracks a file named HEAD at its top', () => {
  let temporaryRoot = ''
  let repository = ''

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    await fs.writeFile(path.join(repository, 'HEAD'), 'a file\n')
    await git(repository, ['add', 'HEAD'])
    await gitAsTester(repository, ['commit', '--quiet', '-m', 'a file named HEAD'])
    await fs.writeFile(path.join(repository, 'HEAD'), 'a file\nmore\n')
    // The precondition: a bare HEAD is ambiguous there.
    await expect(git(repository, ['diff', 'HEAD'])).rejects.toThrow(/ambiguous argument/u)
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  it(
    'counts the lines of its edit in Status',
    async () => {
      const status = repositoryStatus(await getGitStatus(repository))

      expect(status.changedFiles).toEqual([
        expect.objectContaining({ path: 'HEAD', additions: 1, deletions: 0 }),
      ])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'shows its edit in the Changes panel',
    async () => {
      const working = await getWorkingTreeDiff(repository)
      const diff = await getGitDiff(repository)

      expect(working).toMatchObject({ ok: true, files: [{ path: 'HEAD', additions: 1 }] })
      expect(diff).toMatchObject({ ok: true, files: [{ path: 'HEAD', additions: 1 }] })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'counts its commits that no remote has',
    async () => {
      await expect(countUnpublishedCommits(repository)).resolves.toBe(2)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Review round 9 of #610 (A): Revert all failed with Git's raw "ambiguous argument".
  it.each([true, false])(
    'reverts its edit with Revert all (keep untracked files: %s)',
    async (keepUntracked) => {
      await expect(revertAllGitChanges(repository, keepUntracked)).resolves.toMatchObject({
        ok: true,
      })
      await expect(fs.readFile(path.join(repository, 'HEAD'), 'utf8')).resolves.toBe('a file\n')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
