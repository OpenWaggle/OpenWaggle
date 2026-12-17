import { workspaceFolderName } from '../git/workspace-handoff-submodule-refusal'
import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import {
  createHandoffRepository,
  git,
  gitAsTester,
  handOffToNewWorktree,
  REAL_GIT_TEST_TIMEOUT_MS,
  stageSubmodule,
  statusOf,
} from './workspace-handoff-git.test-support'
import { recordIn } from './workspace-handoff-interrupted-apply.test-support'

const FROM_A_FOLDER = ['-c', 'protocol.file.allow=always']
const STORED = 'stored text\n'
const WORKING = 'working text\n'
const SMUDGE = 'sed s/stored/working/'
const CLEAN = 'sed s/working/stored/'

/*
 * A filter a person set up inside one submodule, in that submodule's own repository: Git stores
 * `*.sec` files one way and writes them another. The repository of the submodule in the target
 * does not have the filter. A handoff then wrote those files as Git stores them and said
 * nothing, or, with one of them edited, ended with "did not match its handoff snapshot after
 * apply". It is refused before the first write, by a sentence that names the filter and the
 * submodule.
 */
describe('a Workspace handoff of a submodule whose filter only the source has set up', () => {
  let temporaryRoot = ''
  let repository = ''
  let folder = ''
  let settingsOfThePerson = ''

  /** `lib` holds `a.sec` under the filter "sec", which only the source's repository of it has. */
  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    // The person's own settings for every repository: none, until a test writes some.
    settingsOfThePerson = path.join(temporaryRoot, 'gitconfig-of-the-test')
    await fs.writeFile(settingsOfThePerson, '')
    vi.stubEnv('GIT_CONFIG_GLOBAL', settingsOfThePerson)
    vi.stubEnv('GIT_CONFIG_SYSTEM', settingsOfThePerson)
    const library = path.join(temporaryRoot, 'lib-origin')
    await git(temporaryRoot, ['init', '-b', 'main', library])
    await fs.writeFile(path.join(library, '.gitattributes'), '*.sec filter=sec\n')
    await fs.writeFile(path.join(library, 'a.sec'), STORED)
    await fs.writeFile(path.join(library, 'lib.txt'), 'one\n')
    await git(library, ['add', '.'])
    await gitAsTester(library, ['commit', '-m', 'a file under a filter'])
    await stageSubmodule(repository, library, 'lib')
    await git(repository, ['commit', '-m', 'add the lib submodule'])
    folder = path.join(repository, 'lib')
    await setUpFilterIn(folder)
    await fs.writeFile(path.join(repository, 'src', 'e.txt'), 'two\n')
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /** Sets the filter up in the repository of one checkout of `lib`, and writes `a.sec` with it. */
  async function setUpFilterIn(lib: string) {
    await git(lib, ['config', 'filter.sec.smudge', SMUDGE])
    await git(lib, ['config', 'filter.sec.clean', CLEAN])
    await fs.rm(path.join(lib, 'a.sec'))
    await git(lib, ['checkout', '--', 'a.sec'])
    await expect(fs.readFile(path.join(lib, 'a.sec'), 'utf8')).resolves.toBe(WORKING)
  }

  /** Another checkout of the repository, with `lib` checked out by a repository without the filter. */
  async function existingCheckout() {
    const target = path.join(temporaryRoot, 'existing')
    await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
    await git(target, [...FROM_A_FOLDER, 'submodule', 'update', '--init'])
    await expect(fs.readFile(path.join(target, 'lib', 'a.sec'), 'utf8')).resolves.toBe(STORED)
    return target
  }

  async function handOffInto(target: string) {
    const seed = await captureWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: repository,
      workspaceId: 'filter-only-in-source',
    })
    await applyWorkspaceHandoffSeed({ projectPath: repository, workingPath: target, ...seed })
  }

  async function refusal(target: string) {
    return `Files of submodule lib go through the "sec" filter, which only the repository of lib in the source Workspace (the current checkout) has set up (filter.sec.* in its own configuration), and the target Workspace (${await workspaceFolderName(target)}) would write those files without it. Set filter.sec.* for your user with "git config --global", then hand off again.`
  }

  // A change in `lib` has the handoff check the submodule out in the new worktree, every file.
  it(
    'refuses, before it writes anything, a new worktree that would get the files unfiltered',
    async () => {
      await fs.writeFile(path.join(folder, 'lib.txt'), 'two\n')
      const target = path.join(temporaryRoot, 'target')

      const refused = await handOffToNewWorktree({ temporaryRoot, repository }).catch(
        (error: unknown) => error,
      )

      expect(refused).toMatchObject({
        name: 'WorkspaceHandoffSubmoduleRefusal',
        submodule: 'lib',
        reason: 'filter-only-in-source',
        message: await refusal(target),
      })
      await expect(fs.readFile(path.join(target, 'src', 'e.txt'), 'utf8')).resolves.toBe('one\n')
      await expect(fs.readdir(path.join(target, 'lib'))).resolves.toEqual([])
      await expect(statusOf(target)).resolves.toBe('')
      await expect(recordIn(target)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'refuses, before it writes anything, an edited file under the filter for a checkout that exists',
    async () => {
      await fs.writeFile(path.join(folder, 'a.sec'), 'working text, edited\n')
      const target = await existingCheckout()

      await expect(handOffInto(target)).rejects.toThrow(await refusal(target))

      await expect(fs.readFile(path.join(target, 'src', 'e.txt'), 'utf8')).resolves.toBe('one\n')
      await expect(fs.readFile(path.join(target, 'lib', 'a.sec'), 'utf8')).resolves.toBe(STORED)
      await expect(statusOf(target)).resolves.toBe('')
      await expect(recordIn(target)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The checkout has `a.sec` already and the handoff does not write it.
  it(
    'hands off when no file the handoff writes is under the filter',
    async () => {
      await fs.writeFile(path.join(folder, 'lib.txt'), 'two\n')
      const target = await existingCheckout()

      await handOffInto(target)

      await expect(fs.readFile(path.join(target, 'lib', 'lib.txt'), 'utf8')).resolves.toBe('two\n')
      await expect(statusOf(path.join(target, 'lib'))).resolves.toBe(await statusOf(folder))
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'hands off when the person has the filter set up for every repository',
    async () => {
      await fs.writeFile(
        settingsOfThePerson,
        `[filter "sec"]\n\tsmudge = ${SMUDGE}\n\tclean = ${CLEAN}\n`,
      )
      await fs.writeFile(path.join(folder, 'a.sec'), 'working text, edited\n')

      const target = await handOffToNewWorktree({ temporaryRoot, repository })

      await expect(fs.readFile(path.join(target, 'lib', 'a.sec'), 'utf8')).resolves.toBe(
        'working text, edited\n',
      )
      await expect(statusOf(path.join(target, 'lib'))).resolves.toBe(await statusOf(folder))
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'hands off into a checkout whose own repository of the submodule has the filter too',
    async () => {
      await fs.writeFile(path.join(folder, 'a.sec'), 'working text, edited\n')
      const target = await existingCheckout()
      await setUpFilterIn(path.join(target, 'lib'))

      await handOffInto(target)

      await expect(fs.readFile(path.join(target, 'lib', 'a.sec'), 'utf8')).resolves.toBe(
        'working text, edited\n',
      )
      await expect(statusOf(path.join(target, 'lib'))).resolves.toBe(await statusOf(folder))
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // A setting that runs nothing is no filter: Git writes the files the same with and without it.
  it(
    'hands off when the source only marks the filter required and sets no program for it',
    async () => {
      await git(folder, ['config', '--unset', 'filter.sec.smudge'])
      await git(folder, ['config', '--unset', 'filter.sec.clean'])
      await git(folder, ['config', 'filter.sec.required', 'false'])
      await fs.rm(path.join(folder, 'a.sec'))
      await git(folder, ['checkout', '--', 'a.sec'])
      await fs.writeFile(path.join(folder, 'lib.txt'), 'two\n')

      const target = await handOffToNewWorktree({ temporaryRoot, repository })

      await expect(fs.readFile(path.join(target, 'lib', 'a.sec'), 'utf8')).resolves.toBe(STORED)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
