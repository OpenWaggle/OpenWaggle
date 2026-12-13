import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { removeGitWorktree } from '../git/worktree'
import {
  addSubmodule,
  createHandoffRepository,
  git,
  REAL_GIT_TEST_TIMEOUT_MS,
} from './workspace-handoff-git.test-support'
import {
  exists,
  expectKept,
  FROM_A_FOLDER,
  type RemovalFixture,
  submodulesViaNetwork,
} from './worktree-submodule-removal.test-support'

/*
 * Review round 6 of #610 (A, one more pass). A submodule that is not checked out has an empty
 * folder, and Git lists nothing in it. Files a person put there, or a repository there that Git
 * cannot open, were deleted by the forced removal of a worktree with another submodule checked
 * out: Git, not forced, refuses that worktree.
 */
describe('removing a worktree whose submodule that is not checked out has files in its folder', () => {
  let fixture: RemovalFixture | null = null

  afterEach(async () => {
    if (fixture) await fs.rm(fixture.temporaryRoot, { recursive: true, force: true })
    fixture = null
  })

  /** A worktree with submodules A and B, only B checked out. */
  async function worktreeWithOnlyB() {
    const { temporaryRoot, repository } = await createHandoffRepository()
    await addSubmodule({ temporaryRoot, repository }, 'A')
    await addSubmodule({ temporaryRoot, repository }, 'B')
    const worktree = path.join(temporaryRoot, 'worktree')
    await git(repository, ['worktree', 'add', '-b', 'other', worktree, 'HEAD'])
    await git(worktree, [...FROM_A_FOLDER, 'submodule', 'update', '--init', 'B'])
    await submodulesViaNetwork(worktree, temporaryRoot)
    const created: RemovalFixture = { temporaryRoot, repository, worktree }
    return created
  }

  it(
    'keeps it while the folder holds a file',
    async () => {
      fixture = await worktreeWithOnlyB()
      const held = path.join(fixture.worktree, 'A', 'notes.txt')
      await fs.writeFile(held, 'mine\n')
      await expect(git(fixture.worktree, ['status', '--porcelain'])).resolves.toBe('')

      await expectKept(
        fixture,
        'The folder of submodule A holds files, but no checkout Git can read. Move them out, or force-remove to discard them.',
        [held],
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'removes it when the folder is empty, as Git leaves it',
    async () => {
      fixture = await worktreeWithOnlyB()
      const { repository, worktree } = fixture

      await expect(removeGitWorktree(repository, { path: worktree })).resolves.toMatchObject({
        ok: true,
      })
      await expect(exists(worktree)).resolves.toBe(false)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Review round 7 of #610 (A, limits): what Finder or Explorer leave there is no one's work.
  it(
    'removes it when the folder holds only files an operating system leaves',
    async () => {
      fixture = await worktreeWithOnlyB()
      const { repository, worktree } = fixture
      await fs.writeFile(path.join(worktree, 'A', '.DS_Store'), 'view settings')
      await fs.writeFile(path.join(worktree, 'A', 'Thumbs.db'), 'thumbnails')
      await expect(git(worktree, ['status', '--porcelain'])).resolves.toBe('')

      const result = await removeGitWorktree(repository, { path: worktree })

      expect(result, result.message).toMatchObject({ ok: true })
      await expect(exists(worktree)).resolves.toBe(false)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
