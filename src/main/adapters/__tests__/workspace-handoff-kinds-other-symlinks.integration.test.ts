import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyWorkspaceHandoffSeed } from '../git/workspace-handoff-snapshot'
import { git, REAL_GIT_TEST_TIMEOUT_MS, statusOf } from './workspace-handoff-git.test-support'
import { kinds } from './workspace-handoff-hidden-kinds.test-support'
import {
  makeLink,
  mark,
  turnOff,
  twoCheckouts,
} from './workspace-handoff-kinds-other-settings.test-support'

/*
 * Into a target with `core.symlinks` off a handoff carries a link the source's index names, as
 * the plain file that stands for it there, and refuses by name, before its first write, a link
 * that is one only on the source's disk, or only in its index. Out of a source with the setting
 * off, the file that stands for a link arrives as a link.
 */
describe('a Workspace handoff between checkouts of which one makes no symbolic links', () => {
  let checkouts: Awaited<ReturnType<typeof twoCheckouts>>
  let temporaryRoot = ''
  let repository = ''
  let target = ''

  beforeEach(async () => {
    checkouts = await twoCheckouts()
    ;({ temporaryRoot, repository, target } = checkouts)
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  describe('into a target with core.symlinks off', () => {
    const noLinks = () =>
      `The target Workspace (the worktree of branch existing) makes no symbolic links (core.symlinks is off there), so Git reads a link there only where its index names one.`
    const stage =
      'Stage the file in the source with "git add", or turn core.symlinks on in the target, then hand off again.'

    beforeEach(async () => {
      await turnOff('core.symlinks', target)
      expect((await kinds(target)).current).toBe('a plain file: old.txt')
    })

    it(
      'carries a retargeted link as the file that stands for it',
      async () => {
        await makeLink(repository, 'current', 'src/e.txt')

        await expect(checkouts.handOffAndRollBack()).resolves.toMatchObject({
          current: 'a plain file: src/e.txt',
          status: 'M current',
        })
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    it(
      'carries a link retargeted where Git is told not to look the same way',
      async () => {
        await mark(repository, 'current')
        await makeLink(repository, 'current', 'src/e.txt')
        await fs.writeFile(path.join(repository, 'old.txt'), 'edited\n')

        await expect(checkouts.handOffAndRollBack()).resolves.toMatchObject({
          current: 'a plain file: src/e.txt',
          marks: 'h current\nH plain.txt\nH tool.sh',
        })
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    it(
      'carries a new link that is staged as the file that stands for it',
      async () => {
        await makeLink(repository, 'new-link', 'old.txt')
        await git(repository, ['add', 'new-link'])

        await expect(checkouts.handOffAndRollBack()).resolves.toMatchObject({
          status: 'A  new-link',
        })
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    // A link that is gone from disk is no kind at all, and Git reads that in any checkout.
    it(
      'carries a link that was deleted and not staged',
      async () => {
        await fs.rm(path.join(repository, 'current'))
        const source = await checkouts.capture(repository, 'kinds-source')

        await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source })

        await expect(fs.lstat(path.join(target, 'current'))).rejects.toThrow('ENOENT')
        await expect(statusOf(target)).resolves.toBe('D current')
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    it(
      'refuses, by name, a new link that is not staged',
      async () => {
        await makeLink(repository, 'new-link', 'old.txt')

        await expect(checkouts.refusalThatWritesNothing()).resolves.toBe(
          `File new-link is a symbolic link on disk in the source Workspace, and Git's index there does not say so. ${noLinks()} ${stage}`,
        )
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    it(
      'refuses, by name, a file replaced by a link that is not staged',
      async () => {
        await makeLink(repository, 'plain.txt', 'tool.sh')

        await expect(checkouts.refusalThatWritesNothing()).resolves.toBe(
          `File plain.txt is a symbolic link on disk in the source Workspace, and Git's index there does not say so. ${noLinks()} ${stage}`,
        )
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    it(
      'refuses, by name, a link replaced by a file that is not staged',
      async () => {
        await fs.rm(path.join(repository, 'current'))
        await fs.writeFile(path.join(repository, 'current'), 'a file now\n')

        await expect(checkouts.refusalThatWritesNothing()).resolves.toBe(
          `File current is a symbolic link in Git's index in the source Workspace, and on disk it is not. ${noLinks()} ${stage}`,
        )
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    it(
      'refuses, by name, a file replaced by a link where Git is told not to look',
      async () => {
        await mark(repository, 'plain.txt')
        await makeLink(repository, 'plain.txt', 'tool.sh')
        await fs.writeFile(path.join(repository, 'old.txt'), 'edited\n')

        await expect(checkouts.refusalThatWritesNothing()).resolves.toBe(
          `File plain.txt is a symbolic link on disk in the source Workspace, and Git's index there does not say so. ${noLinks()} Take the mark that keeps Git from looking at the file off in the source and stage the file, or turn core.symlinks on in the target, then hand off again.`,
        )
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )
  })

  describe('out of a source with core.symlinks off', () => {
    beforeEach(async () => {
      await turnOff('core.symlinks', repository)
    })

    it(
      'carries a retargeted link, which is a file there, as a link',
      async () => {
        await fs.writeFile(path.join(repository, 'current'), 'src/e.txt')

        await expect(checkouts.handOffAndRollBack()).resolves.toMatchObject({
          current: 'a link to src/e.txt',
          status: 'M current',
        })
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    it(
      'carries one retargeted where Git is told not to look as a link',
      async () => {
        await mark(repository, 'current')
        await fs.writeFile(path.join(repository, 'current'), 'src/e.txt')
        await fs.writeFile(path.join(repository, 'old.txt'), 'edited\n')

        await expect(checkouts.handOffAndRollBack()).resolves.toMatchObject({
          current: 'a link to src/e.txt',
          marks: 'h current\nH plain.txt\nH tool.sh',
        })
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )
  })
})
