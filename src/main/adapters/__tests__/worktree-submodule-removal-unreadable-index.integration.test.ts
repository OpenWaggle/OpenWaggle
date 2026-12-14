import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { removeGitWorktree, validateGitWorktreeRemoval } from '../git/worktree'
import { submoduleRemovalRefusal } from '../git/worktree-submodules'
import { REAL_GIT_TEST_TIMEOUT_MS } from './workspace-handoff-git.test-support'
import {
  exists,
  gitDirOf,
  LOCK_ONLY,
  type RemovalFixture,
  worktreeWithSubmodules,
} from './worktree-submodule-removal.test-support'

const UNREADABLE = 'Its submodules could not be checked, so removing it could lose their work.'

/*
 * Review round 6 of #610 (A residual). The walk read the worktree's index without requiring it:
 * an index Git could not read listed no submodules, so the checked-out ones went unread and
 * Settings > Worktrees named their repositories as no longer checked out. It now fails closed.
 */
describe('removing a worktree whose index cannot be read', () => {
  let fixture: RemovalFixture | null = null

  afterEach(async () => {
    if (fixture) await fs.rm(fixture.temporaryRoot, { recursive: true, force: true })
    fixture = null
  })

  it(
    'keeps it as one whose submodules could not be checked',
    async () => {
      fixture = await worktreeWithSubmodules('A')
      const { repository, worktree } = fixture
      await fs.writeFile(path.join(await gitDirOf(worktree), 'index'), 'not an index\n')

      await expect(submoduleRemovalRefusal(worktree)).resolves.toBe(UNREADABLE)
      const validated = await validateGitWorktreeRemoval(repository, { path: worktree })
      expect(validated.ok).toBe(false)
      // Review round 7 (A-P3): Remove says so too, not Git's own sentence with code unknown.
      for (const payload of [{}, LOCK_ONLY]) {
        await expect(
          removeGitWorktree(repository, { path: worktree, ...payload }),
        ).resolves.toMatchObject({ ok: false, code: 'dirty-worktree', message: UNREADABLE })
      }
      await expect(exists(path.join(worktree, 'A', 'lib.txt'))).resolves.toBe(true)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
