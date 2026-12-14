import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createHandoffRepository,
  git,
  REAL_GIT_TEST_TIMEOUT_MS,
} from './workspace-handoff-git.test-support'
import {
  changeKindsWhereGitDoesNotLook,
  commitThreeKinds,
  kinds,
} from './workspace-handoff-hidden-kinds.test-support'
import {
  CHECKED,
  FLAGS_SET,
  HIDDEN_EDITS_WRITTEN,
  recordIn,
  startApp,
  stoppedAfter,
} from './workspace-handoff-interrupted-apply.test-support'

/*
 * The app quits after a handoff made a link point elsewhere, a file executable, or a file a
 * link, each under a flag that keeps Git from looking. The next handoff puts every path back as
 * the checkout had it, kind and all.
 */
describe('a handoff of links and modes Git does not look at that the app quit in the middle of', () => {
  let temporaryRoot = ''
  let repository = ''
  let target = ''

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    await commitThreeKinds(repository)
    target = path.join(temporaryRoot, 'existing')
    await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
    await changeKindsWhereGitDoesNotLook(repository)
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  it.each([HIDDEN_EDITS_WRITTEN, FLAGS_SET, CHECKED])(
    'makes each path what the target had there, when the app quit after %s',
    async (step) => {
      const before = await kinds(target)
      const app = await startApp()
      const seed = await app.capture({
        projectPath: repository,
        workingPath: repository,
        workspaceId: 'interrupted',
      })
      await stoppedAfter(step, () =>
        app.apply({ projectPath: repository, workingPath: target, ...seed }),
      )
      expect(await kinds(target)).not.toEqual(before)

      const again = await startApp()
      await again.capture({ projectPath: repository, workingPath: target, workspaceId: 'again' })

      expect(await kinds(target)).toEqual(before)
      await expect(recordIn(target)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
