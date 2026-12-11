import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createHandoffRepository,
  everythingIn,
  git,
  REAL_GIT_TEST_TIMEOUT_MS,
} from './workspace-handoff-git.test-support'
import {
  RECORD,
  recordIn,
  startApp,
  stoppedAfter,
} from './workspace-handoff-interrupted-apply.test-support'

/*
 * Review round 3 of #610 (B-P1). The path-by-path undo read a path whose folder is now a file
 * (lstat fails with ENOTDIR) as absent, and put it back with `checkout-index --force`, which
 * unlinks the file in the way. When a handoff turned folder src/ (holding src/e.txt) into file
 * src, quit after writing it, and the person then edited src, taking the apply back deleted the
 * person's src. Such a path is now one that differs, unless the file in its way is one of the
 * undo's own, which it removes first, and the path is read again after that.
 */
describe('taking back an apply that turned a folder into a file', () => {
  let temporaryRoot = ''
  let repository = ''
  let target = ''

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    target = path.join(temporaryRoot, 'existing')
    await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
    await git(repository, ['rm', '-r', '-q', 'src'])
    await fs.writeFile(path.join(repository, 'src'), 'a file now\n')
    await git(repository, ['add', 'src'])
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /** Sends the handoff, and the app quits once the files are written. */
  async function quitAfterTheFiles() {
    const app = await startApp()
    const seed = await app.capture({
      projectPath: repository,
      workingPath: repository,
      workspaceId: 'folder-to-file',
    })
    const handoff = { projectPath: repository, workingPath: target, ...seed }
    await stoppedAfter('Workspace handoff worktree patch', () => app.apply(handoff))
    await expect(recordIn(target)).resolves.toBe(RECORD)
    await expect(fs.readFile(path.join(target, 'src'), 'utf8')).resolves.toBe('a file now\n')
    return handoff
  }

  /** The app starts again, and the next read of the checkout takes the apply back first. */
  async function readAgain(snapshotRef: string) {
    const app = await startApp()
    return app
      .capture({
        projectPath: repository,
        workingPath: target,
        workspaceId: 'after',
        incoming: snapshotRef,
      })
      .then(
        () => 'read',
        (error: unknown) => String(error),
      )
  }

  it(
    'keeps the file the person edited since, where the folder was',
    async () => {
      const handoff = await quitAfterTheFiles()
      await fs.writeFile(path.join(target, 'src'), 'mine\n')

      await readAgain(handoff.snapshotRef)

      await expect(fs.readFile(path.join(target, 'src'), 'utf8')).resolves.toBe('mine\n')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'puts the folder back when the file in its way is the one the handoff wrote',
    async () => {
      const before = await everythingIn(target)

      const handoff = await quitAfterTheFiles()

      await expect(readAgain(handoff.snapshotRef)).resolves.toBe('read')
      await expect(everythingIn(target)).resolves.toEqual(before)
      await expect(recordIn(target)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
