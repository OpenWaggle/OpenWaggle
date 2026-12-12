import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  commitInSubmodule,
  git,
  REAL_GIT_TEST_TIMEOUT_MS,
} from './workspace-handoff-git.test-support'
import {
  FLAGS_SET_IN_SUBMODULE,
  startApp,
  stoppedAfter,
} from './workspace-handoff-interrupted-apply.test-support'
import {
  hookRuns,
  noHooksFoldersUnder,
  personWritesRef,
  REF_HOOK,
  WAYS,
} from './workspace-handoff-person-hooks.test-support'
import {
  editWhatGitDoesNotLookAt,
  editWhatGitSkips,
  existingCheckout,
  planNewFile,
  repositoryWithLibrary,
  submoduleIn,
} from './workspace-handoff-submodule-hidden.test-support'

/*
 * The app quits in the middle of a carry. What the next handoff takes back in the submodule is
 * as much the app's own work as the carry was: its index flags first, which only the hook Git
 * runs after it wrote an index can see, then the checkout and its commit.
 */
describe("a handoff the app quit in the middle of, and the person's Git hooks in a submodule", () => {
  let temporaryRoot = ''
  let repository = ''
  let folder = ''

  beforeEach(async () => {
    ;({ temporaryRoot, repository, folder } = await repositoryWithLibrary())
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  it(
    'runs none of them while it takes the carry back, and leaves no folder of its own',
    async () => {
      await commitInSubmodule(folder, 'two\n')
      await editWhatGitDoesNotLookAt(folder)
      await editWhatGitSkips(folder)
      await planNewFile(folder)
      const target = await existingCheckout(temporaryRoot, repository)
      const lib = path.join(target, 'lib')
      const log = path.join(temporaryRoot, 'ran-in-the-target')
      await WAYS[0].install(lib, log)
      const before = await submoduleIn(target)
      await hookRuns(log)

      const app = await startApp()
      const seed = await app.capture({
        projectPath: repository,
        workingPath: repository,
        workspaceId: 'interrupted',
      })
      await stoppedAfter(FLAGS_SET_IN_SUBMODULE, () =>
        app.apply({ projectPath: repository, workingPath: target, ...seed }),
      )
      const carried = await hookRuns(log)
      // The app was stopped inside the carry, so the folder its Git was pointed at is still there.
      const left = await noHooksFoldersUnder(temporaryRoot)
      const again = await startApp()
      await again.capture({ projectPath: repository, workingPath: target, workspaceId: 'again' })

      expect(carried).toEqual([])
      expect(await hookRuns(log)).toEqual([])
      expect(left).toHaveLength(1)
      expect(await noHooksFoldersUnder(temporaryRoot)).toEqual([])
      expect(await submoduleIn(target)).toEqual(before)
      await hookRuns(log)

      await personWritesRef(lib)
      expect(await hookRuns(log)).toEqual([`${REF_HOOK} ${await fs.realpath(lib)}`])
      expect(await git(lib, ['rev-parse', '--verify', 'refs/heads/of-the-person'])).not.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
