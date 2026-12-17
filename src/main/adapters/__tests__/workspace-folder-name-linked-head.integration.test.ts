import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { workspaceFolderName } from '../git/workspace-handoff-submodule-refusal'
import {
  createHandoffRepository,
  git,
  REAL_GIT_TEST_TIMEOUT_MS,
} from './workspace-handoff-git.test-support'

/*
 * A refusal names a worktree by the branch its HEAD file names. It read the file through a link:
 * a HEAD that is a link to its branch, as core.preferSymlinkRefs writes it, gave the branch's
 * commit, and the worktree was named by its folder.
 */
describe('the name a refusal gives a worktree whose HEAD is a link', () => {
  let temporaryRoot: string | null = null

  afterEach(async () => {
    if (temporaryRoot) await fs.rm(temporaryRoot, { recursive: true, force: true })
    temporaryRoot = null
  })

  it(
    'is its branch',
    async () => {
      const created = await createHandoffRepository()
      temporaryRoot = created.temporaryRoot
      const worktree = path.join(created.temporaryRoot, 'worktree')
      await git(created.repository, ['worktree', 'add', '-b', 'ow/work', worktree, 'HEAD'])
      const head = path.join(await git(worktree, ['rev-parse', '--absolute-git-dir']), 'HEAD')
      // As core.preferSymlinkRefs writes it, made by hand: Git has nominated the setting for removal.
      await fs.rm(head)
      await fs.symlink('refs/heads/ow/work', head)
      await expect(git(worktree, ['symbolic-ref', 'HEAD'])).resolves.toBe('refs/heads/ow/work')

      expect(await workspaceFolderName(worktree)).toBe('the worktree of branch ow/work')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
