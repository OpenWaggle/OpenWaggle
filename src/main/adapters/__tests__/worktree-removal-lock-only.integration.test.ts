import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { removeGitWorktree } from '../git/worktree'
import { git, REAL_GIT_TEST_TIMEOUT_MS } from './workspace-handoff-git.test-support'
import {
  exists,
  gitDirOf,
  LOCK_ONLY,
  type RemovalFixture,
  worktreeWithSubmodules,
} from './worktree-submodule-removal.test-support'

/*
 * Review round 6 of #610 (A-P2). A lock-only force passed `--force --force` to Git for a worktree
 * that was not locked, so Git looked at nothing: a folder under the worktree's `modules`, which
 * Git refuses a removal for, was deleted with what it held.
 */
describe('a lock-only force of a worktree that is not locked', () => {
  let fixture: RemovalFixture | null = null

  afterEach(async () => {
    if (fixture) await fs.rm(fixture.temporaryRoot, { recursive: true, force: true })
    fixture = null
  })

  it(
    'does not force Git past what it refuses a removal for',
    async () => {
      fixture = await worktreeWithSubmodules()
      const { repository, worktree } = fixture
      const held = path.join(await gitDirOf(worktree), 'modules', 'X', 'notes.txt')
      await fs.mkdir(path.dirname(held), { recursive: true })
      await fs.writeFile(held, 'mine\n')

      const result = await removeGitWorktree(repository, { path: worktree, ...LOCK_ONLY })

      expect(result.ok).toBe(false)
      await expect(exists(held)).resolves.toBe(true)
      await expect(exists(worktree)).resolves.toBe(true)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'still forces Git past a lock that is there, for a clean worktree',
    async () => {
      fixture = await worktreeWithSubmodules('A')
      const { repository, worktree } = fixture
      await git(repository, ['worktree', 'lock', worktree])

      await expect(
        removeGitWorktree(repository, { path: worktree, ...LOCK_ONLY }),
      ).resolves.toMatchObject({ ok: true })
      await expect(exists(worktree)).resolves.toBe(false)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
