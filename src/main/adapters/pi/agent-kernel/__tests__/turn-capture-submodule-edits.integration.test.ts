import fs from 'node:fs/promises'
import path from 'node:path'
import { splitUnifiedDiffIntoFileDiffs } from '@shared/utils/turn-diff-parse'
import { afterEach, describe, expect, it } from 'vitest'
import {
  addSubmodule,
  commitInSubmodule,
  createHandoffRepository,
  REAL_GIT_TEST_TIMEOUT_MS,
} from '../../../__tests__/workspace-handoff-git.test-support'
import { getGitDiff } from '../../../../services/git/status-service'
import { captureWorktreeSnapshotForTests, turnDiffForTests } from '../turn-capture'

/*
 * What a Turn records of a submodule, as the Git integration guide says (QA round 19 of #610):
 * its commit moving, not edits left uncommitted in its checkout. A Turn's snapshot is a commit of
 * the project's tree, where a submodule is its commit, so those edits change nothing in it; the
 * Working tree shows that submodule with the Submodule note.
 */
describe('a Turn and the edits inside a submodule', () => {
  let temporaryRoot = ''

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  async function repositoryWithSubmodule() {
    const created = await createHandoffRepository()
    temporaryRoot = created.temporaryRoot
    const { folder } = await addSubmodule(created)
    return { repository: created.repository, folder }
  }

  it(
    'records no change for edits left uncommitted in a submodule',
    async () => {
      const { repository, folder } = await repositoryWithSubmodule()
      await fs.writeFile(path.join(folder, 'lib.txt'), 'edited\n')

      const snapshot = await captureWorktreeSnapshotForTests(repository)
      const tree = await getGitDiff(repository)

      expect(snapshot).toBeNull()
      if (!tree.ok) throw new Error(tree.message)
      expect(tree.files.map((file) => file.path)).toEqual(['lib'])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'records the submodule when its commit moves',
    async () => {
      const { repository, folder } = await repositoryWithSubmodule()
      await commitInSubmodule(folder, 'two\n')

      const snapshot = await captureWorktreeSnapshotForTests(repository)
      const turn = await turnDiffForTests(repository, null, snapshot, [])

      expect(splitUnifiedDiffIntoFileDiffs(turn).map((row) => row.path)).toEqual(['lib'])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
