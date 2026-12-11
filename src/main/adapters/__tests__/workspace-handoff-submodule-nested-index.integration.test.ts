import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { git, openWaggleRefs, REAL_GIT_TEST_TIMEOUT_MS } from './workspace-handoff-git.test-support'
import { repositoryWithNestedSubmodules } from './workspace-handoff-submodule-nested.test-support'

/** What the handoff's code writes to the app's log, by level. */
const log = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }))
vi.mock('../../logger', () => ({ createLogger: () => log }))

const { captureWorkspaceHandoffSeed } = await import('../git/workspace-handoff-snapshot')

function changed(workspace: string, nested: string) {
  return `Submodule lib in the source Workspace (${workspace}) has a submodule of its own, ${nested}, with changes or at another commit. A handoff carries submodules one level deep: commit or discard the changes in ${nested} there first.`
}
function hidden(workspace: string, nested: string, file: string) {
  return `Submodule lib in the source Workspace (${workspace}) has a submodule of its own, ${nested}, where file ${file} has changes that Git is told not to look at (assume-unchanged or skip-worktree). A handoff carries submodules one level deep: commit or discard the changes to ${file} in ${nested} there first.`
}
function inUse(workspace: string, nested: string) {
  return `Submodule lib in the source Workspace (${workspace}) has a submodule of its own, ${nested}, that is not checked out, and its folder holds files. Git lists none of them, so a handoff would leave them behind: move them away, or check ${nested} out, there first.`
}

/*
 * What a handoff reads in the submodules below the one level it carries. A marked file there was
 * compared with the nested submodule's commit, which is what its index holds only while nothing
 * is staged: it is compared with the index itself now. And a nested submodule that is not checked
 * out was passed whatever its folder held: one with files in its folder, which Git does not
 * list, is refused by name now, and one that holds nothing is passed and named in the log.
 */
describe('a Workspace handoff over nested submodules whose index or folder is not as its commit', () => {
  let temporaryRoot = ''
  let repository = ''
  let folder = ''
  let deep = ''

  beforeEach(async () => {
    ;({ temporaryRoot, repository, folder } = await repositoryWithNestedSubmodules())
    deep = path.join(folder, 'deep')
    log.info.mockClear()
    await fs.writeFile(path.join(repository, 'old.txt'), 'edited\n')
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  function capture() {
    return captureWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: repository,
      workspaceId: 'nested-index',
    })
  }

  // The file holds what is staged: Git shows a staged change, and hides no edit.
  it(
    'takes a marked file that holds what is staged there for a change Git shows',
    async () => {
      await fs.writeFile(path.join(deep, 'deep.txt'), 'staged\n')
      await git(deep, ['add', 'deep.txt'])
      await git(deep, ['update-index', '--assume-unchanged', 'deep.txt'])

      await expect(capture()).rejects.toMatchObject({
        reason: 'nested-submodule-changed',
        message: changed(repository, 'lib/deep'),
      })

      await expect(openWaggleRefs(repository)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The file is back to what the commit has, which is not what is staged, and Git does not look.
  it(
    'refuses a marked file that no longer holds what is staged there, by name',
    async () => {
      await fs.writeFile(path.join(deep, 'deep.txt'), 'staged\n')
      await git(deep, ['add', 'deep.txt'])
      await git(deep, ['update-index', '--assume-unchanged', 'deep.txt'])
      await fs.writeFile(path.join(deep, 'deep.txt'), 'one\n')

      await expect(capture()).rejects.toMatchObject({
        reason: 'nested-submodule-hidden-edit',
        message: hidden(repository, 'lib/deep', 'deep.txt'),
      })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'passes a nested submodule that is not checked out and holds nothing, and logs which',
    async () => {
      await git(folder, ['submodule', 'deinit', '--force', 'deep'])
      await expect(fs.readdir(deep)).resolves.toEqual([])

      await expect(capture()).resolves.toMatchObject({ snapshotRef: expect.any(String) })

      expect(log.info).toHaveBeenCalledWith(
        'Left submodules that are not checked out and hold nothing out of a handoff',
        { workspace: repository, submodule: 'lib', notCheckedOut: ['lib/deep'] },
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'refuses, by name, a nested submodule that is not checked out and has files in its folder',
    async () => {
      await git(folder, ['submodule', 'deinit', '--force', 'deep'])
      await fs.writeFile(path.join(deep, 'notes.txt'), 'of the person\n')

      await expect(capture()).rejects.toMatchObject({
        name: 'WorkspaceHandoffSubmoduleRefusal',
        submodule: 'lib',
        reason: 'nested-submodule-folder-in-use',
        message: inUse(repository, 'lib/deep'),
      })

      await expect(openWaggleRefs(repository)).resolves.toBe('')
      await expect(fs.readFile(path.join(deep, 'notes.txt'), 'utf8')).resolves.toBe(
        'of the person\n',
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'refuses one two submodules down, by its whole path',
    async () => {
      await git(deep, ['submodule', 'deinit', '--force', 'deeper'])
      await fs.writeFile(path.join(deep, 'deeper', 'notes.txt'), 'of the person\n')

      await expect(capture()).rejects.toThrow(inUse(repository, 'lib/deep/deeper'))
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'logs nothing when every nested submodule is checked out',
    async () => {
      await expect(capture()).resolves.toMatchObject({ snapshotRef: expect.any(String) })

      expect(log.info).not.toHaveBeenCalledWith(
        'Left submodules that are not checked out and hold nothing out of a handoff',
        expect.anything(),
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
