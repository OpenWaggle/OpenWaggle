import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import {
  createHandoffRepository,
  git,
  openWaggleRefs,
  REAL_GIT_TEST_TIMEOUT_MS,
  statusOf,
} from './workspace-handoff-git.test-support'

const MISSING_PROGRAM = 'openwaggle-test-program-that-is-not-installed'
const LONG_AGO = new Date('2020-01-01T00:00:00Z')

/*
 * A filter marked required whose program is not installed, as Git LFS is for a person who cloned
 * without it. Git stopped the capture in the middle ("fatal: big.bin: clean filter 'big' failed"),
 * and it stopped it for a checkout nobody had edited, because the capture read every file again.
 */
describe('a Workspace handoff under a required filter whose program is missing', () => {
  let temporaryRoot = ''
  let repository = ''
  let target = ''

  /**
   * `big.bin` is committed under the required filter `big` and checked out in a second worktree,
   * while the filter's program is there. Both checkouts hold it older than their index, like
   * every file that is not being written this second.
   */
  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    target = path.join(temporaryRoot, 'existing')
    await git(repository, ['config', 'filter.big.clean', 'cat'])
    await git(repository, ['config', 'filter.big.smudge', 'cat'])
    await git(repository, ['config', 'filter.big.required', 'true'])
    await fs.writeFile(path.join(repository, '.gitattributes'), '*.bin filter=big\n')
    await fs.writeFile(path.join(repository, 'big.bin'), 'large\n')
    await git(repository, ['add', '.'])
    await git(repository, ['commit', '-m', 'a file under a required filter'])
    await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
    for (const checkout of [repository, target]) {
      await fs.utimes(path.join(checkout, 'big.bin'), LONG_AGO, LONG_AGO)
      await git(checkout, ['update-index', '-q', '--refresh'])
    }
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  async function loseTheProgram(...settings: readonly string[]) {
    for (const setting of settings) {
      await git(repository, ['config', `filter.big.${setting}`, `${MISSING_PROGRAM} %f`])
    }
  }

  function capture(workingPath: string, workspaceId: string) {
    return captureWorkspaceHandoffSeed({ projectPath: repository, workingPath, workspaceId })
  }

  it(
    'hands off a checkout whose filtered file nobody edited',
    async () => {
      await loseTheProgram('clean', 'smudge')
      await fs.writeFile(path.join(repository, 'old.txt'), 'edited\n')

      const source = await capture(repository, 'filter-source')
      await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source })

      await expect(fs.readFile(path.join(target, 'old.txt'), 'utf8')).resolves.toBe('edited\n')
      await expect(statusOf(target)).resolves.toBe('M old.txt')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'refuses an edited file under the filter by naming the filter and its program',
    async () => {
      await loseTheProgram('clean', 'smudge')
      await fs.writeFile(path.join(repository, 'big.bin'), 'larger, and edited\n')

      await expect(capture(repository, 'filter-source')).rejects.toThrow(
        `Files in this Workspace go through the "big" filter, which is marked required, and its program, ${MISSING_PROGRAM}, is not installed or not on the PATH. Install ${MISSING_PROGRAM}, then hand the Workspace off again.`,
      )

      await expect(openWaggleRefs(repository)).resolves.toBe('')
      await expect(statusOf(repository)).resolves.toBe('M big.bin')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The program went missing between the capture and a later apply, or only for writing files.
  it(
    'refuses, before it writes the target, a file the target cannot write through the filter',
    async () => {
      await fs.writeFile(path.join(repository, 'new.bin'), 'new\n')
      await fs.writeFile(path.join(repository, 'old.txt'), 'edited\n')
      const source = await capture(repository, 'filter-source')
      await loseTheProgram('smudge')

      await expect(
        applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...source }),
      ).rejects.toThrow(
        `Files in the target Workspace go through the "big" filter, which is marked required, and its program, ${MISSING_PROGRAM}, is not installed or not on the PATH.`,
      )

      await expect(statusOf(target)).resolves.toBe('')
      await expect(fs.readFile(path.join(target, 'old.txt'), 'utf8')).resolves.not.toBe('edited\n')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
