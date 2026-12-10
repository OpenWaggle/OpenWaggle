import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runBoundedGitMutation } from '../../services/git/git-mutation-bounds'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import { createGitWorktree } from '../git/worktree'
import {
  addSubmodule,
  commitInSubmodule,
  createHandoffRepository,
  filesUnder,
  git,
  gitAsTester,
  projectState,
  REAL_GIT_TEST_TIMEOUT_MS,
} from './workspace-handoff-git.test-support'

const CHILD_LIMIT_MS = 1500
const NOT_PUT_BACK = 'could not be put back'

/*
 * A carry that fails partway (the fetch, the checkout, the submodule's own patches, a comparison)
 * leaves nothing in the target: the checkout it made is removed with its repository, the one it
 * moved is moved back, and the next send starts from the same target.
 */
describe('a Workspace handoff refused while it carried a submodule', () => {
  let temporaryRoot = ''
  let repository = ''
  let folder = ''

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    ;({ folder } = await addSubmodule({ temporaryRoot, repository }))
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /** Git configuration of the person, which every Git child reads from now on. */
  async function personConfigures(lines: string[]) {
    const config = path.join(temporaryRoot, 'person.gitconfig')
    await fs.writeFile(config, `${lines.join('\n')}\n`)
    vi.stubEnv('GIT_CONFIG_GLOBAL', config)
  }

  /** An ignore rule made after the capture: the submodule in the target then reads without the file. */
  async function ignoreTheUntrackedFile() {
    const rules = path.join(temporaryRoot, 'ignore')
    await fs.writeFile(rules, 'untracked.txt\n')
    await personConfigures(['[core]', `\texcludesFile = ${rules}`])
  }

  function capture(workspaceId: string) {
    return captureWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: repository,
      workspaceId,
    })
  }

  function applyTo(target: string, seed: { sourceHead: string; snapshotRef: string }) {
    return applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...seed })
  }

  async function newWorktree(sourceHead: string) {
    const target = path.join(temporaryRoot, 'target')
    const created = await createGitWorktree(repository, {
      path: target,
      branch: 'ow/target',
      baseRef: sourceHead,
    })
    expect(created.ok).toBe(true)
    return target
  }

  /** Every file of a checkout and of its own Git directory, by name. */
  async function everythingIn(target: string) {
    const gitDir = await git(target, ['rev-parse', '--absolute-git-dir'])
    return { files: await filesUnder(target), gitDir: await filesUnder(gitDir) }
  }

  it(
    'removes the submodule it checked out in a new worktree, and carries it on the next send',
    async () => {
      await commitInSubmodule(folder, 'two\n')
      await fs.writeFile(path.join(folder, 'untracked.txt'), 'untracked\n')
      const source = await projectState(repository)
      const seed = await capture('refused-new')
      const target = await newWorktree(seed.sourceHead)
      const before = await everythingIn(target)
      await ignoreTheUntrackedFile()

      const refusal = await applyTo(target, seed).catch((error: unknown) => String(error))

      expect(refusal).toContain('Submodule lib did not match its handoff snapshot after apply.')
      expect(refusal).not.toContain(NOT_PUT_BACK)
      await expect(everythingIn(target)).resolves.toEqual(before)
      await expect(git(target, ['status', '--porcelain'])).resolves.toBe('')

      vi.unstubAllEnvs()
      await applyTo(target, seed)
      await expect(projectState(target)).resolves.toEqual(source)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'moves the submodule of an existing checkout back to its commit and branch',
    async () => {
      const target = path.join(temporaryRoot, 'existing')
      await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
      await git(target, ['-c', 'protocol.file.allow=always', 'submodule', 'update', '--init'])
      await git(path.join(target, 'lib'), ['checkout', '-b', 'mine'])
      const before = { state: await projectState(target), files: await filesUnder(target) }
      await commitInSubmodule(folder, 'two\n')
      await git(repository, ['add', 'lib'])
      await fs.writeFile(path.join(folder, 'lib.txt'), 'edited\n')
      await fs.writeFile(path.join(folder, 'untracked.txt'), 'untracked\n')
      const seed = await capture('refused-existing')
      await ignoreTheUntrackedFile()

      const refusal = await applyTo(target, seed).catch((error: unknown) => String(error))

      expect(refusal).toContain('Submodule lib did not match its handoff snapshot after apply.')
      expect(refusal).not.toContain(NOT_PUT_BACK)
      expect(before.state.submodule?.branch).toBe('refs/heads/mine')
      await expect(projectState(target)).resolves.toEqual(before.state)
      await expect(filesUnder(target)).resolves.toEqual(before.files)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // What an LFS download or any other filter that waits does to the checkout of a submodule.
  it(
    'stops a submodule checkout whose filter waits, says so, and leaves the target as it was',
    async () => {
      await fs.writeFile(path.join(folder, '.gitattributes'), '*.bin filter=waits\n')
      await fs.writeFile(path.join(folder, 'large.bin'), 'content\n')
      await git(folder, ['add', '.'])
      await gitAsTester(folder, ['commit', '-m', 'a filtered file'])
      const seed = await capture('waits')
      const target = await newWorktree(seed.sourceHead)
      const before = await everythingIn(target)
      await personConfigures(['[filter "waits"]', '\tsmudge = sleep 600'])
      const started = Date.now()

      const refusal = await runBoundedGitMutation(CHILD_LIMIT_MS, () =>
        applyTo(target, seed).catch((error: unknown) => String(error)),
      )

      expect(refusal.value).toContain(
        'Checking out submodule lib failed: Git did not finish in time and was stopped.',
      )
      expect(refusal.value).not.toContain(NOT_PUT_BACK)
      expect(Date.now() - started).toBeLessThan(REAL_GIT_TEST_TIMEOUT_MS / 2)
      await expect(everythingIn(target)).resolves.toEqual(before)
      await expect(git(target, ['status', '--porcelain'])).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'refuses, before it writes, a submodule the target has checked out with edits of its own',
    async () => {
      const target = path.join(temporaryRoot, 'existing')
      await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
      await git(target, ['-c', 'protocol.file.allow=always', 'submodule', 'update', '--init'])
      await fs.writeFile(path.join(target, 'lib', 'mine.txt'), 'mine\n')
      const before = { state: await projectState(target), all: await everythingIn(target) }
      await commitInSubmodule(folder, 'two\n')
      const seed = await capture('target-edits')

      await expect(applyTo(target, seed)).rejects.toThrow(
        'Submodule lib has changes of its own in the target Workspace',
      )

      await expect(projectState(target)).resolves.toEqual(before.state)
      await expect(everythingIn(target)).resolves.toEqual(before.all)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
