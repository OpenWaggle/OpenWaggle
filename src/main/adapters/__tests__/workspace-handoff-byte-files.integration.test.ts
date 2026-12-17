import { workspaceFolderName } from '../git/workspace-handoff-submodule-refusal'
import fs from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { systemFailure } from '../git/__tests__/file-system-doubles.test-support'
import {
  installFileSystemOverrides,
  restoreNodePlatformServices,
} from '../../test-support/platform-file-system'
import {
  createHandoffRepository,
  everythingIn,
  filesUnder,
  git,
  REAL_GIT_TEST_TIMEOUT_MS,
} from './workspace-handoff-git.test-support'
import {
  BYTES_OUT_OF_GIT,
  startApp,
  stoppedAfter,
} from './workspace-handoff-interrupted-apply.test-support'

/** Whether a move out of the Git directory's scratch folder fails as one across disks does. */
const gitDirectory = vi.hoisted(() => ({ onAnotherDisk: false }))

beforeAll(() => {
  installFileSystemOverrides((real) => ({
    rename: (from, to) => {
      if (!gitDirectory.onAnotherDisk || !from.includes('openwaggle-handoff-bytes')) {
        return real.rename(from, to)
      }
      const message = 'EXDEV: cross-device link not permitted'
      return Effect.fail(systemFailure({ code: 'EXDEV', method: 'rename', path: from, message }))
    },
  }))
})
afterAll(restoreNodePlatformServices)

const AS_THE_SOURCE_HELD_IT = 'two\r\nlines\r\n'
/** A file of ours among the person's files: `git unpack-file`'s, or one beside its path. */
const OURS = /merge_file|openwaggle-handoff/u

/*
 * A handoff gives a file the bytes the source held on disk by writing them to a new file and
 * moving that onto the path. `git unpack-file` made the new file in the checkout's top folder, as
 * `.merge_file_XXXXXX`, and an app that stopped before the move left it there for the person.
 */
describe('the files a Workspace handoff writes bytes through', () => {
  let temporaryRoot = ''
  let repository = ''
  let target = ''
  const edited = () => path.join(target, 'src', 'e.txt')

  /** `* text=auto` stores `src/e.txt` with LF; the source holds it with CRLF, edited. */
  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    await fs.writeFile(path.join(repository, '.gitattributes'), '* text=auto\n')
    await git(repository, ['add', '.'])
    await git(repository, ['commit', '-m', 'text=auto'])
    target = path.join(temporaryRoot, 'existing')
    await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
    await fs.writeFile(path.join(repository, 'src', 'e.txt'), AS_THE_SOURCE_HELD_IT)
  })

  afterEach(async () => {
    gitDirectory.onAnotherDisk = false
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  async function handoffWith(app: Awaited<ReturnType<typeof startApp>>) {
    const seed = await app.capture({
      projectPath: repository,
      workingPath: repository,
      workspaceId: 'bytes',
    })
    return { projectPath: repository, workingPath: target, ...seed }
  }

  /** Whatever reads the checkout next takes the apply back; then the handoff is sent again. */
  async function startAgainAndSend(handoff: Awaited<ReturnType<typeof handoffWith>>) {
    const app = await startApp()
    await app.capture({
      projectPath: repository,
      workingPath: target,
      workspaceId: 'bytes-after',
      incoming: handoff.snapshotRef,
    })
    return { app, afterTheUndo: await everythingIn(target) }
  }

  it(
    'leaves no file among the person’s when the app quits before the bytes are moved onto the path',
    async () => {
      const before = await everythingIn(target)
      const app = await startApp()
      const handoff = await handoffWith(app)

      await stoppedAfter(BYTES_OUT_OF_GIT, () => app.apply(handoff))

      expect((await filesUnder(target)).filter((name) => OURS.test(name))).toEqual([])
      // The file Git wrote is in the checkout's own Git directory, and the undo removes it.
      const again = await startAgainAndSend(handoff)
      expect(again.afterTheUndo).toEqual(before)
      await again.app.apply(handoff)
      await expect(fs.readFile(edited(), 'utf8')).resolves.toBe(AS_THE_SOURCE_HELD_IT)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'removes a file an older build left in the top folder, and one left beside a path',
    async () => {
      const before = await everythingIn(target)
      const app = await startApp()
      const handoff = await handoffWith(app)
      await stoppedAfter('Workspace handoff worktree patch', () => app.apply(handoff))
      await fs.writeFile(path.join(target, '.merge_file_AbC123'), AS_THE_SOURCE_HELD_IT)
      await fs.writeFile(
        path.join(target, 'src', '.openwaggle-handoff-0f8fad5b-d9cb-469f-a165-70867728950e.tmp'),
        AS_THE_SOURCE_HELD_IT,
      )

      const again = await startAgainAndSend(handoff)

      expect(again.afterTheUndo).toEqual(before)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The name alone proves nothing: Git's own merge tools write files of that name.
  it(
    'keeps a file of that name whose bytes are not a file’s of the handoff, and says so',
    async () => {
      const app = await startApp()
      const handoff = await handoffWith(app)
      await stoppedAfter('Workspace handoff worktree patch', () => app.apply(handoff))
      const theirs = path.join(target, '.merge_file_ZzZ999')
      await fs.writeFile(theirs, 'not ours\n')

      const again = await startApp()
      await expect(again.apply(handoff)).rejects.toThrow(
        `A handoff into ${await workspaceFolderName(target)} was not finished, and the Workspace could not be put back as it was before that handoff: its files still differ from the ones it had. Commit or discard what the Workspace holds now, then hand off again.`,
      )

      await expect(fs.readFile(theirs, 'utf8')).resolves.toBe('not ours\n')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // A linked worktree's Git directory is in its repository, which can be on another disk.
  it(
    'writes the bytes through a file beside the path when the Git directory is on another disk',
    async () => {
      gitDirectory.onAnotherDisk = true
      const app = await startApp()

      await app.apply(await handoffWith(app))

      await expect(fs.readFile(edited(), 'utf8')).resolves.toBe(AS_THE_SOURCE_HELD_IT)
      expect((await filesUnder(target)).filter((name) => OURS.test(name))).toEqual([])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
