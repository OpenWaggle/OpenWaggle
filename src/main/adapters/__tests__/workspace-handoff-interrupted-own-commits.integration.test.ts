import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { workspaceFolderName } from '../git/workspace-handoff-submodule-refusal'
import { git, gitAsTester, REAL_GIT_TEST_TIMEOUT_MS } from './workspace-handoff-git.test-support'
import {
  carried,
  RECORD,
  recordIn,
  sourceWithEveryKindOfChange,
  startApp,
  stoppedAfter,
} from './workspace-handoff-interrupted-apply.test-support'

/*
 * An interrupted apply is taken back by whatever opens the checkout next. Where the apply had
 * created a submodule's checkout, taking it back deletes that checkout's files and its repository,
 * so it is kept when a person has made a commit there since. The check read the repository's refs
 * and not its reflogs: a commit a person had made and then stepped back from, which only a reflog
 * still reached, was deleted with the repository.
 */
describe('a submodule checkout an interrupted handoff created, and a person committed in', () => {
  let temporaryRoot = ''
  let repository = ''
  let target = ''
  let library = ''

  beforeEach(async () => {
    ;({ temporaryRoot, repository, target } = await sourceWithEveryKindOfChange())
    library = path.join(target, 'lib')
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /** Sends the source's handoff to the target with an app that quits once the submodule is written. */
  async function quitWithTheSubmoduleWritten() {
    const app = await startApp()
    const seed = await app.capture({
      projectPath: repository,
      workingPath: repository,
      workspaceId: 'interrupted',
    })
    const handoff = { projectPath: repository, workingPath: target, ...seed }
    await stoppedAfter('submodule lib handoff worktree patch', () => app.apply(handoff))
    await expect(recordIn(target)).resolves.toBe(RECORD)
    return handoff
  }

  /** A commit of the person's in the submodule, with a file of its own. */
  async function commitInLibrary() {
    await fs.writeFile(path.join(library, 'mine.txt'), 'mine\n')
    await git(library, ['add', '--all'])
    await gitAsTester(library, ['commit', '-m', 'mine'])
    return git(library, ['rev-parse', 'HEAD'])
  }

  const kept = async () =>
    `A handoff into ${await workspaceFolderName(target)} was not finished, and the Workspace could not be put back as it was before that handoff: submodule lib holds files or commits the interrupted handoff did not bring. Commit or discard what the Workspace holds now, then hand off again.`

  it(
    'keeps it while the commit is the one checked out',
    async () => {
      const handoff = await quitWithTheSubmoduleWritten()
      const mine = await commitInLibrary()

      const app = await startApp()
      await expect(app.apply(handoff)).rejects.toThrow(await kept())

      await expect(git(library, ['rev-parse', 'HEAD'])).resolves.toBe(mine)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'keeps it when the person stepped back from the commit and only a reflog reaches it',
    async () => {
      const handoff = await quitWithTheSubmoduleWritten()
      const mine = await commitInLibrary()
      await git(library, ['reset', '--hard', '--quiet', 'HEAD~1'])
      // No ref reaches it, no file of it is left, and it can still be had back from the reflog.
      await expect(git(library, ['for-each-ref', '--contains', mine])).resolves.toBe('')
      await expect(fs.access(path.join(library, 'mine.txt'))).rejects.toThrow()
      await expect(git(library, ['reflog', '--format=%H'])).resolves.toContain(mine)

      const app = await startApp()
      await expect(app.apply(handoff)).rejects.toThrow(await kept())

      await expect(git(library, ['show', `${mine}:mine.txt`])).resolves.toBe('mine')
      await expect(recordIn(target)).resolves.toBe(RECORD)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The person has it on a branch elsewhere, or does not want it: the reflog is theirs to clear.
  it(
    'is taken back, and the handoff sent again arrives, once the reflog no longer holds the commit',
    async () => {
      const handoff = await quitWithTheSubmoduleWritten()
      await commitInLibrary()
      await git(library, ['reset', '--hard', '--quiet', 'HEAD~1'])
      await git(library, ['reflog', 'expire', '--expire=now', '--all'])

      const app = await startApp()
      await app.apply(handoff)

      await expect(carried(target)).resolves.toEqual(await carried(repository))
      await expect(recordIn(target)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
