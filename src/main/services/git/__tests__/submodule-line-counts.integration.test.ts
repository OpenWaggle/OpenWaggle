import fs from 'node:fs/promises'
import path from 'node:path'
import { parseTurnDiffFilesFromUnifiedDiff } from '@shared/utils/turn-diff-parse'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  addSubmodule,
  commitInSubmodule,
  createHandoffRepository,
  git,
  REAL_GIT_TEST_TIMEOUT_MS,
} from '../../../adapters/__tests__/workspace-handoff-git.test-support'
import { getGitBranchDiff, getGitDiff, getGitStatus } from '../status-service'
import { getLocalVcsStatus } from '../vcs-status-service'
import { repositoryStatus } from './repository-status.test-support'

/*
 * Review round 3 of #610 (A-P2b). A submodule's change is written as "-Subproject commit <old>"
 * and "+Subproject commit <new>", which are no lines of a file. The Changes panel counted none
 * for it, while Status's numstat counted a moved one 1 1 and the Turn parser +1 -1, so the top
 * bar, Session Summary, the commit dialog, the Turn picker and the chat card read "+1 -1". Every
 * count now comes from the same rule.
 */
describe('the line counts of a submodule’s change', () => {
  let temporaryRoot = ''
  let repository = ''
  let lib = ''

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    ;({ folder: lib } = await addSubmodule({ temporaryRoot, repository }))
    await fs.writeFile(path.join(repository, 'src', 'e.txt'), 'two\n')
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /** Every count of the Working tree for `lib` and for the project's own edit, src/e.txt. */
  async function workingTreeCounts() {
    const [status, diff, vcs, turn] = await Promise.all([
      getGitStatus(repository).then(repositoryStatus),
      getGitDiff(repository),
      getLocalVcsStatus(repository, { resolvePushDestination: false }),
      git(repository, ['diff', 'HEAD']).then(parseTurnDiffFilesFromUnifiedDiff),
    ])
    if (!diff.ok || !vcs.ok) throw new Error('The Working tree could not be read.')
    const of = (files: readonly { readonly path: string }[], name: string) =>
      files.find((file) => file.path === name)
    return {
      status: [status.additions, status.deletions, of(status.changedFiles, 'lib')],
      panel: of(diff.files, 'lib'),
      vcs: [vcs.status.workingTree.insertions, vcs.status.workingTree.deletions],
      turn: of(turn, 'lib'),
    }
  }

  it.each([
    ['moved to another commit', () => commitInSubmodule(lib, 'two\n')],
    ['holding edits at the same commit', () => fs.writeFile(path.join(lib, 'lib.txt'), 'two\n')],
  ])(
    'is none in every count of the Working tree when it is %s',
    async (_change, change) => {
      await change()

      const counts = await workingTreeCounts()

      expect(counts.status).toEqual([
        1,
        1,
        expect.objectContaining({ path: 'lib', additions: 0, deletions: 0 }),
      ])
      expect(counts.panel).toMatchObject({ additions: 0, deletions: 0 })
      expect(counts.vcs).toEqual([1, 1])
      expect(counts.turn).toEqual({ path: 'lib', additions: 0, deletions: 0 })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'is none in the Branch diff when a commit of the branch moved it',
    async () => {
      await git(repository, ['switch', '--quiet', '-c', 'work'])
      await commitInSubmodule(lib, 'two\n')
      await git(repository, ['commit', '--quiet', '--all', '-m', 'move lib'])

      const diff = await getGitBranchDiff(repository, 'main')

      if (!diff.ok) throw new Error(diff.message)
      expect(diff.files.find((file) => file.path === 'lib')).toMatchObject({
        additions: 0,
        deletions: 0,
      })
      expect(diff.files.find((file) => file.path === 'src/e.txt')).toMatchObject({
        additions: 1,
        deletions: 1,
      })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  /*
   * Review round 3 of #610 (A-P3c). A submodule replaced by a file is a type change with a side of
   * each. It was read as a submodule, so the file's own lines counted none; it counts them now, and
   * not the submodule side's "Subproject commit" line, which Git's numstat counts as a deletion.
   */
  it(
    'counts the file’s own lines when a file replaced the submodule',
    async () => {
      await git(repository, ['rm', '--quiet', '--cached', 'lib'])
      await fs.rm(lib, { recursive: true, force: true })
      await fs.writeFile(lib, 'one\ntwo\nthree\n')
      await git(repository, ['add', 'lib'])

      const [status, diff] = await Promise.all([
        getGitStatus(repository).then(repositoryStatus),
        getGitDiff(repository),
      ])

      if (!diff.ok) throw new Error(diff.message)
      expect(status.changedFiles.find((file) => file.path === 'lib')).toMatchObject({
        additions: 3,
        deletions: 0,
      })
      expect(diff.files.find((file) => file.path === 'lib')).toMatchObject({
        additions: 3,
        deletions: 0,
      })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
