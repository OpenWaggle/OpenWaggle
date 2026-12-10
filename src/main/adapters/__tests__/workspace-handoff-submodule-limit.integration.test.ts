import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import { createGitWorktree } from '../git/worktree'
import {
  addSubmodule,
  createHandoffRepository,
  everythingIn,
  git,
  gitAsTester,
  REAL_GIT_TEST_TIMEOUT_MS,
} from './workspace-handoff-git.test-support'

// The limit of a local Git mutation is five minutes; these cases get a second and a half of it.
vi.mock('../../services/git/git-mutation-bounds', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/git/git-mutation-bounds')>()),
  GIT_LOCAL_MUTATION_CHILD_LIMIT_MS: 1500,
}))

/*
 * No caller of a handoff apply runs it under a Git mutation's limit, so the carry of a submodule
 * sets one itself. A filter that waits, which is what an LFS download that never answers does,
 * then ends as a refusal that says so, with the target as it was.
 */
describe('a Workspace handoff whose submodule filter never answers', () => {
  let temporaryRoot = ''
  let repository = ''
  let folder = ''

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    ;({ folder } = await addSubmodule({ temporaryRoot, repository }))
    await fs.writeFile(path.join(folder, '.gitattributes'), '*.bin filter=waits\n')
    await git(folder, ['add', '.'])
    await gitAsTester(folder, ['commit', '-m', 'filter the binaries'])
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  async function refusalOfHandOff() {
    const seed = await captureWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: repository,
      workspaceId: 'waits',
    })
    const target = path.join(temporaryRoot, 'target')
    await createGitWorktree(repository, {
      path: target,
      branch: 'ow/waits',
      baseRef: seed.sourceHead,
    })
    const before = await everythingIn(target)
    const config = path.join(temporaryRoot, 'person.gitconfig')
    await fs.writeFile(config, '[filter "waits"]\n\tsmudge = sleep 600\n')
    vi.stubEnv('GIT_CONFIG_GLOBAL', config)

    const refusal = await applyWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: target,
      ...seed,
    }).catch((error: unknown) => String(error))

    vi.unstubAllEnvs()
    expect(refusal).not.toContain('could not be put back')
    await expect(everythingIn(target)).resolves.toEqual(before)
    return refusal
  }

  // The file is in the submodule's commit, so the checkout writes it.
  it(
    'stops the checkout and says so',
    async () => {
      await fs.writeFile(path.join(folder, 'committed.bin'), 'content\n')
      await git(folder, ['add', '.'])
      await gitAsTester(folder, ['commit', '-m', 'a filtered file'])

      await expect(refusalOfHandOff()).resolves.toContain(
        'Checking out submodule lib failed: Git did not finish in time and was stopped.',
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The file is an uncommitted one, so the submodule's own patch writes it with `git apply`.
  it(
    'stops the patch that writes an uncommitted file and says so',
    async () => {
      await fs.writeFile(path.join(folder, 'uncommitted.bin'), 'content\n')

      const refusal = await refusalOfHandOff()

      expect(refusal).toContain('Applying submodule lib handoff worktree patch failed')
      expect(refusal).toContain('Git did not finish in time and was stopped.')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
