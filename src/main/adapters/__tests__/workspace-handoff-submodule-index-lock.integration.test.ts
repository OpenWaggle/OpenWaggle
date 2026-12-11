import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import { git, REAL_GIT_TEST_TIMEOUT_MS, statusOf } from './workspace-handoff-git.test-support'
import {
  existingCheckout,
  repositoryWithLibrary,
} from './workspace-handoff-submodule-hidden.test-support'

/*
 * A submodule has an index of its own, in its own Git directory, and Git locks it with a file of
 * its own. A Git that was killed inside the submodule left that file, and a handoff into the
 * checkout then failed on it with Git's sentence alone; the refusal named only the project's
 * lock file, which was not there.
 */
describe('a Workspace handoff into a checkout whose submodule has a lock file a stopped Git left', () => {
  let temporaryRoot = ''
  let repository = ''
  let target = ''

  /** The source's submodule has a staged file, so the handoff writes the target's index of it. */
  beforeEach(async () => {
    const library = await repositoryWithLibrary()
    ;({ temporaryRoot, repository } = library)
    await fs.writeFile(path.join(library.folder, 'staged.txt'), 'staged\n')
    await git(library.folder, ['add', 'staged.txt'])
    target = await existingCheckout(temporaryRoot, repository)
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  const lockOf = (checkout: string) =>
    git(checkout, ['rev-parse', '--path-format=absolute', '--git-path', 'index.lock'])

  it(
    'names the lock file in the submodule, leaves it, and applies once the person deleted it',
    async () => {
      const lock = await lockOf(path.join(target, 'lib'))
      await fs.writeFile(lock, '')
      const handoff = {
        projectPath: repository,
        workingPath: target,
        ...(await captureWorkspaceHandoffSeed({
          projectPath: repository,
          workingPath: repository,
          workspaceId: 'locked',
        })),
      }

      const refusal = await applyWorkspaceHandoffSeed(handoff).then(
        () => '',
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      )

      // In the submodule's own Git directory, under the checkout's `modules`.
      expect(lock).toContain(`${path.sep}modules${path.sep}lib${path.sep}index.lock`)
      expect(refusal).toContain(
        `Git's lock file ${lock} is in the way: a Git command is running in that checkout, or one was stopped while it held the lock. Once no Git runs there, delete that file and hand off again.`,
      )
      // The project's own index is not locked, and is not named.
      expect(refusal).not.toContain(await lockOf(target))
      await expect(fs.readFile(lock, 'utf8')).resolves.toBe('')
      await expect(statusOf(target)).resolves.toBe('')

      await fs.rm(lock)
      await applyWorkspaceHandoffSeed(handoff)

      await expect(statusOf(path.join(target, 'lib'))).resolves.toBe('A  staged.txt')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'names both lock files when the project has one too',
    async () => {
      const locks = [await lockOf(target), await lockOf(path.join(target, 'lib'))]
      const handoff = {
        projectPath: repository,
        workingPath: target,
        ...(await captureWorkspaceHandoffSeed({
          projectPath: repository,
          workingPath: repository,
          workspaceId: 'locked',
        })),
      }
      for (const lock of locks) await fs.writeFile(lock, '')

      const refusal = await applyWorkspaceHandoffSeed(handoff).then(
        () => '',
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      )

      for (const lock of locks) expect(refusal).toContain(`Git's lock file ${lock} is in the way`)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
