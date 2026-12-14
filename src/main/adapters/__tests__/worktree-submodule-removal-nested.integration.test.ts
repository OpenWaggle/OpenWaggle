import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { removeGitWorktree, validateGitWorktreeRemoval } from '../git/worktree'
import { submoduleRemovalRefusal } from '../git/worktree-submodules'
import { git, gitAsTester, REAL_GIT_TEST_TIMEOUT_MS } from './workspace-handoff-git.test-support'
import { repositoryWithNestedSubmodules } from './workspace-handoff-submodule-nested.test-support'
import { submodulesViaNetwork } from './worktree-submodule-removal.test-support'

/*
 * Review round 3 of #610 (B-P0): removal forces Git past its refusal of a worktree with a
 * submodule once its own checks pass, and those read only the first level. A nested submodule's
 * repository lives under the first-level one's (`<worktree Git dir>/modules/lib/modules/deep`)
 * and goes with the worktree, so a stash, a branch or a commit only a reflog reached there was
 * deleted without a prompt, where Git, unforced, refused. The checks now read every depth, and a
 * first-level repository's reflog too.
 */
describe('removing a worktree whose submodules have submodules of their own', () => {
  let temporaryRoot = ''
  let repository = ''
  let worktree = ''
  const inWorktree = (...names: string[]) => path.join(worktree, ...names)

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await repositoryWithNestedSubmodules())
    worktree = path.join(temporaryRoot, 'worktree')
    await git(repository, ['worktree', 'add', '-b', 'other', worktree, 'HEAD'])
    // The test's own setup may clone from a folder.
    await git(worktree, [
      ...['-c', 'protocol.file.allow=always', 'submodule', 'update', '--init', '--recursive'],
    ])
    await submodulesViaNetwork(worktree, temporaryRoot)
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  const exists = (target: string) =>
    fs.stat(target).then(
      () => true,
      () => false,
    )
  const repositoryOf = (checkout: string) => git(checkout, ['rev-parse', '--absolute-git-dir'])

  /** A commit on a branch of the checkout's own, which it then leaves, clean, where it was. */
  async function commitOnBranch(checkout: string, file: string) {
    const was = await git(checkout, ['rev-parse', 'HEAD'])
    await git(checkout, ['switch', '--quiet', '-c', 'side'])
    await fs.writeFile(path.join(checkout, file), 'mine\n')
    await gitAsTester(checkout, ['commit', '--quiet', '--all', '-m', 'mine'])
    await git(checkout, ['switch', '--quiet', '--detach', was])
  }

  /** A commit only the checkout's reflog reaches: made, then left. */
  async function commitOnlyInReflog(checkout: string, file: string) {
    const was = await git(checkout, ['rev-parse', 'HEAD'])
    await fs.writeFile(path.join(checkout, file), 'mine\n')
    await gitAsTester(checkout, ['commit', '--quiet', '--all', '-m', 'mine'])
    await git(checkout, ['switch', '--quiet', '--detach', was])
  }

  async function stash(checkout: string, file: string) {
    await fs.writeFile(path.join(checkout, file), 'mine\n')
    await gitAsTester(checkout, ['stash', '--quiet'])
  }

  it(
    'removes it when no submodule at any depth holds anything of its own',
    async () => {
      await expect(submoduleRemovalRefusal(worktree)).resolves.toBeNull()
      await expect(removeGitWorktree(repository, { path: worktree })).resolves.toMatchObject({
        ok: true,
      })
      await expect(exists(worktree)).resolves.toBe(false)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it.each([
    {
      work: 'a stash in a nested submodule',
      checkout: ['lib', 'deep'],
      make: (checkout: string) => stash(checkout, 'deep.txt'),
      sentence: 'Submodule lib/deep has stashed changes.',
    },
    {
      work: 'a stash two levels down',
      checkout: ['lib', 'deep', 'deeper'],
      make: (checkout: string) => stash(checkout, 'deeper.txt'),
      sentence: 'Submodule lib/deep/deeper has stashed changes.',
    },
    {
      work: 'an unpushed local branch in a nested submodule',
      checkout: ['lib', 'deep'],
      make: (checkout: string) => commitOnBranch(checkout, 'deep.txt'),
      sentence: "Submodule lib/deep has commits that are not on its remote's branches",
    },
    {
      work: 'a commit only the first-level submodule’s reflog reaches',
      checkout: ['lib'],
      make: (checkout: string) => commitOnlyInReflog(checkout, 'lib.txt'),
      sentence: "Submodule lib has commits that are not on its remote's branches",
    },
  ])(
    'keeps it, by name, while it holds $work',
    async ({ checkout, make, sentence }) => {
      const folder = inWorktree(...checkout)
      const held = await repositoryOf(folder)
      await make(folder)
      // Git's status in the first-level submodule shows nothing of it.
      await expect(git(inWorktree('lib'), ['status', '--porcelain'])).resolves.toBe('')

      for (const payload of [{}, { force: true, lockOnly: true }]) {
        const result = await removeGitWorktree(repository, { path: worktree, ...payload })
        expect(result).toMatchObject({ ok: false, code: 'dirty-worktree' })
        expect(result.message).toContain(sentence)
      }
      const validated = await validateGitWorktreeRemoval(repository, { path: worktree })
      expect(validated.message).toContain(sentence)
      await expect(submoduleRemovalRefusal(worktree)).resolves.toContain(sentence)
      await expect(exists(held)).resolves.toBe(true)
      await expect(exists(worktree)).resolves.toBe(true)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // A nested checkout that cannot be read is not vouched for: Git is not forced, and refuses.
  it(
    'keeps it, without forcing Git, when a nested submodule cannot be read',
    async () => {
      const held = await repositoryOf(inWorktree('lib', 'deep'))
      await fs.writeFile(path.join(held, 'index'), 'not an index\n')

      const result = await removeGitWorktree(repository, { path: worktree })

      expect(result.ok).toBe(false)
      await expect(submoduleRemovalRefusal(worktree)).resolves.toBe(
        'Its submodules could not be checked, so removing it could lose their work.',
      )
      await expect(exists(held)).resolves.toBe(true)
      await expect(exists(worktree)).resolves.toBe(true)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
