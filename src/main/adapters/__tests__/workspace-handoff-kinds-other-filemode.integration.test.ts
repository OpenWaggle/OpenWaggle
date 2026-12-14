import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { git, REAL_GIT_TEST_TIMEOUT_MS } from './workspace-handoff-git.test-support'
import { SCRIPT } from './workspace-handoff-hidden-kinds.test-support'
import {
  makeLink,
  mark,
  turnOff,
  twoCheckouts,
} from './workspace-handoff-kinds-other-settings.test-support'

const EDITED_SCRIPT = 'echo two\n'

/*
 * Into a target with `core.fileMode` off a handoff carries an executable bit the source's index
 * has, and sets it on disk, and refuses by name, before its first write, a bit that is only on
 * the source's disk, or only in its index. Out of a source with the setting off, a file arrives
 * under the mode that source's index has: its Git does not read the bit from disk.
 */
describe('a Workspace handoff between checkouts of which one does not read modes from disk', () => {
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

  describe('into a target with core.fileMode off', () => {
    const noModes = () =>
      `The target Workspace (the worktree of branch existing) does not read a file's executable bit from disk (core.fileMode is off there), so Git knows a file as executable there only where its index says so.`
    const stage =
      'Stage the file in the source with "git add", or turn core.fileMode on in the target, then hand off again.'

    beforeEach(async () => {
      await turnOff('core.fileMode', target)
    })

    it(
      'carries a staged executable bit, and sets it on disk',
      async () => {
        await fs.chmod(path.join(repository, 'tool.sh'), 0o755)
        await git(repository, ['add', 'tool.sh'])

        await expect(checkouts.handOffAndRollBack()).resolves.toMatchObject({
          tool: `an executable file: ${SCRIPT}`,
          status: 'M  tool.sh',
        })
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    it(
      'refuses, by name, an executable bit that is not staged',
      async () => {
        await fs.chmod(path.join(repository, 'tool.sh'), 0o755)

        await expect(checkouts.refusalThatWritesNothing()).resolves.toBe(
          `File tool.sh is executable on disk in the source Workspace, and Git's index there does not say so. ${noModes()} ${stage}`,
        )
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    it(
      'refuses, by name, a new executable file that is not staged',
      async () => {
        await fs.writeFile(path.join(repository, 'run.sh'), SCRIPT, { mode: 0o755 })

        await expect(checkouts.refusalThatWritesNothing()).resolves.toBe(
          `File run.sh is executable on disk in the source Workspace, and Git's index there does not say so. ${noModes()} ${stage}`,
        )
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    it(
      'refuses, by name, an executable bit taken off without staging that',
      async () => {
        await fs.chmod(path.join(repository, 'tool.sh'), 0o755)
        await git(repository, ['add', 'tool.sh'])
        await fs.chmod(path.join(repository, 'tool.sh'), 0o644)

        await expect(checkouts.refusalThatWritesNothing()).resolves.toBe(
          `File tool.sh is executable in Git's index in the source Workspace, and on disk it is not. ${noModes()} ${stage}`,
        )
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    it(
      'refuses, by name, an executable bit set where Git is told not to look',
      async () => {
        await mark(repository, 'tool.sh')
        await fs.chmod(path.join(repository, 'tool.sh'), 0o755)
        await fs.writeFile(path.join(repository, 'old.txt'), 'edited\n')

        await expect(checkouts.refusalThatWritesNothing()).resolves.toBe(
          `File tool.sh is executable on disk in the source Workspace, and Git's index there does not say so. ${noModes()} Take the mark that keeps Git from looking at the file off in the source and stage the file, or turn core.fileMode on in the target, then hand off again.`,
        )
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    // A link has no executable bit: the target reads the link itself from disk.
    it(
      'carries an executable file replaced by a link that is not staged',
      async () => {
        await fs.chmod(path.join(repository, 'tool.sh'), 0o755)
        await git(repository, ['add', 'tool.sh'])
        await makeLink(repository, 'tool.sh', 'plain.txt')

        await expect(checkouts.handOffAndRollBack()).resolves.toMatchObject({
          tool: 'a link to plain.txt',
          status: 'MT tool.sh',
        })
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    it(
      'carries an edit to a file, under the mode its index has',
      async () => {
        await fs.writeFile(path.join(repository, 'tool.sh'), EDITED_SCRIPT)

        await expect(checkouts.handOffAndRollBack()).resolves.toMatchObject({
          tool: `a plain file: ${EDITED_SCRIPT}`,
        })
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )
  })

  // That source's Git does not read the bit from disk, so it is no part of what the source holds.
  describe('out of a source with core.fileMode off', () => {
    beforeEach(async () => {
      await turnOff('core.fileMode', repository)
    })

    it(
      'carries an edited file without the executable bit it has only on the source’s disk',
      async () => {
        await fs.chmod(path.join(repository, 'tool.sh'), 0o755)
        await fs.writeFile(path.join(repository, 'tool.sh'), EDITED_SCRIPT)

        await expect(checkouts.handOffAndRollBack()).resolves.toMatchObject({
          tool: `a plain file: ${EDITED_SCRIPT}`,
          status: 'M tool.sh',
        })
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )

    it(
      'carries a new file the same way',
      async () => {
        await fs.writeFile(path.join(repository, 'run.sh'), SCRIPT, { mode: 0o755 })

        await expect(checkouts.handOffAndRollBack()).resolves.toMatchObject({ status: '?? run.sh' })
      },
      REAL_GIT_TEST_TIMEOUT_MS,
    )
  })
})
