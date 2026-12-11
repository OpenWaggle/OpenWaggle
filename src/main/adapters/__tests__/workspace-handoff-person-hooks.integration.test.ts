import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { restoreWorkspaceHandoffSeed } from '../git/workspace-handoff-restore'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
  releaseWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import {
  commitInSubmodule,
  handOffToNewWorktree,
  REAL_GIT_TEST_TIMEOUT_MS,
} from './workspace-handoff-git.test-support'
import {
  hookRuns,
  hooksForEveryRepository,
  noHooksFoldersUnder,
  personWritesRef,
  REF_HOOK,
  WAYS,
} from './workspace-handoff-person-hooks.test-support'
import {
  editWhatGitDoesNotLookAt,
  existingCheckout,
  planNewFile,
  repositoryWithLibrary,
  submoduleIn,
} from './workspace-handoff-submodule-hidden.test-support'

/*
 * A handoff writes refs of its own in a submodule's repository and moves the checkout the target
 * has of it. Each of those commands ran the person's hooks: a `reference-transaction` hook once
 * for every ref the handoff keeps, moves or deletes, and a `post-index-change` hook for every
 * index it wrote. Those hooks are for the person's changes, so the handoff's own commands in a
 * submodule now run none, and a command the person runs there still runs them all.
 */
describe("a Workspace handoff and the person's Git hooks in a submodule", () => {
  let temporaryRoot = ''
  let repository = ''
  let folder = ''

  beforeEach(async () => {
    ;({ temporaryRoot, repository, folder } = await repositoryWithLibrary())
    // The temporary folder is a link on some systems, and a hook names the folder it ran in.
    temporaryRoot = await fs.realpath(temporaryRoot)
    repository = path.join(temporaryRoot, path.basename(repository))
    folder = path.join(repository, path.basename(folder))
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /** A commit, an edit, a new file and an edit Git does not look at, in the source's submodule. */
  async function changeTheSubmodule() {
    await commitInSubmodule(folder, 'two\n')
    await fs.writeFile(path.join(folder, 'lib.txt'), 'edited\n')
    await planNewFile(folder)
    await editWhatGitDoesNotLookAt(folder)
  }

  function capture(workingPath: string, workspaceId: string, incoming?: string) {
    return captureWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath,
      workspaceId,
      ...(incoming === undefined ? {} : { incoming }),
    })
  }

  it.each(WAYS)(
    'runs no hook kept $way while it captures, carries, takes back and releases',
    async ({ install }) => {
      await changeTheSubmodule()
      const target = await existingCheckout(temporaryRoot, repository)
      const inSource = path.join(temporaryRoot, 'ran-in-the-source')
      const inTarget = path.join(temporaryRoot, 'ran-in-the-target')
      await install(folder, inSource)
      await install(path.join(target, 'lib'), inTarget)
      const before = await submoduleIn(target)
      // Reading the two checkouts is the test's doing, not the handoff's.
      await Promise.all([hookRuns(inSource), hookRuns(inTarget)])

      const source = await capture(repository, 'hooks-source')
      const own = await capture(target, 'hooks-target', source.snapshotRef)
      const handoff = { projectPath: repository, workingPath: target, ...source }
      await applyWorkspaceHandoffSeed(handoff)
      const applied = [await hookRuns(inSource), await hookRuns(inTarget)]
      const carried = await submoduleIn(target)
      await Promise.all([hookRuns(inSource), hookRuns(inTarget)])
      await restoreWorkspaceHandoffSeed({
        projectPath: repository,
        workingPath: target,
        sourceHead: source.sourceHead,
        appliedSnapshotRef: source.snapshotRef,
        targetSnapshotRef: own.snapshotRef,
      })
      await releaseWorkspaceHandoffSeed(repository, source.snapshotRef)
      await releaseWorkspaceHandoffSeed(repository, own.snapshotRef)

      expect(applied).toEqual([[], []])
      expect([await hookRuns(inSource), await hookRuns(inTarget)]).toEqual([[], []])
      // The handoff did its work all the same.
      expect(carried).toEqual(await submoduleIn(repository))
      expect(await submoduleIn(target)).toEqual(before)
      // Nothing of it is left in any Git directory, and nothing was written to a setting.
      expect(await noHooksFoldersUnder(temporaryRoot)).toEqual([])
      await Promise.all([hookRuns(inSource), hookRuns(inTarget)])

      // What the person does there runs their hooks as before.
      await personWritesRef(folder)
      await personWritesRef(path.join(target, 'lib'))
      expect(await hookRuns(inSource)).toEqual([`${REF_HOOK} ${folder}`])
      expect(await hookRuns(inTarget)).toEqual([`${REF_HOOK} ${path.join(target, 'lib')}`])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // A repository the handoff creates has no hooks folder and no settings of its own yet: the
  // hooks it would run are the ones the person keeps for every repository.
  it(
    'runs no hook the person keeps for every repository in a submodule repository it creates',
    async () => {
      await changeTheSubmodule()
      const log = path.join(temporaryRoot, 'ran')
      await hooksForEveryRepository(temporaryRoot, log)
      await hookRuns(log)

      const target = await handOffToNewWorktree({ temporaryRoot, repository })

      const ran = await hookRuns(log)
      const created = path.join(target, 'lib')
      expect(await submoduleIn(target)).toEqual(await submoduleIn(repository))
      expect(ran.filter((line) => line.endsWith(` ${folder}`))).toEqual([])
      expect(ran.filter((line) => line.endsWith(` ${created}`))).toEqual([])
      // The project's own refs are the person's to watch: the hook ran for the handoff's there.
      expect(ran).toContain(`${REF_HOOK} ${repository}`)
      expect(ran).toContain(`${REF_HOOK} ${target}`)
      expect(await noHooksFoldersUnder(temporaryRoot)).toEqual([])
      await hookRuns(log)

      await personWritesRef(created)
      expect(await hookRuns(log)).toEqual([`${REF_HOOK} ${created}`])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
