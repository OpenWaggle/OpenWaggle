import fs from 'node:fs/promises'
import path from 'node:path'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addSubmodule,
  commitInSubmodule,
  createHandoffRepository,
  git,
  gitAsTester,
  REAL_GIT_TEST_TIMEOUT_MS,
} from '../../adapters/__tests__/workspace-handoff-git.test-support'
import { listGitWorktrees, removeGitWorktree } from '../../adapters/git/worktree'
import { submoduleRemovalRefusal } from '../../adapters/git/worktree-submodules'
import {
  countUncommittedChanges,
  countUnpublishedCommits,
} from '../../adapters/git/worktree-usage-git'
import { GitWorktreeService } from '../../ports/git-worktree-service'
import { SessionWorkspaceResourceRepository } from '../../ports/session-workspace-resource-repository'
import { SettingsService } from '../../services/settings-service'
import { submodulesViaNetwork } from '../../adapters/__tests__/worktree-submodule-removal.test-support'

vi.mock('../worktree-usage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../worktree-usage')>()),
  gatherWorktreeUsageFacts: () => Effect.succeed({ facts: {} }),
  usageOfWorktree: (worktreePath: string) => ({ path: worktreePath, sessions: [], blockers: [] }),
}))
vi.mock('../retained-workspace-preparation', () => ({
  listRetainedPreparation: () => Effect.succeed({ workspaces: [] }),
}))

const { listWorktreeInventory } = await import('../worktree-inventory')

const FROM_A_FOLDER = ['-c', 'protocol.file.allow=always']
const IN_SUBMODULE =
  'Submodule lib has uncommitted changes. Commit and push them, or force-remove to discard them.'

/*
 * Settings > Worktrees did not look inside submodules. A worktree whose only uncommitted or
 * unpushed work was in a submodule was listed under "Safe to remove", and Remove then refused it.
 * The list now asks the check removal runs. Real Git, with the repository opened as the project.
 */
describe('Settings > Worktrees and the work in a submodule', () => {
  let temporaryRoot = ''
  let repository = ''

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    await addSubmodule({ temporaryRoot, repository })
    const origin = path.join(temporaryRoot, 'origin.git')
    await git(temporaryRoot, ['init', '--quiet', '--bare', '-b', 'main', origin])
    await git(repository, ['remote', 'add', 'origin', origin])
    await git(repository, ['push', '--quiet', 'origin', 'main'])
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /** A worktree of the project on its own branch, with its submodule checked out. */
  async function worktreeWithSubmodule(name: string) {
    const worktree = path.join(temporaryRoot, name)
    await git(repository, ['worktree', 'add', '--quiet', '-b', name, worktree, 'main'])
    await git(worktree, [...FROM_A_FOLDER, 'submodule', 'update', '--init', '--quiet'])
    await submodulesViaNetwork(worktree, temporaryRoot)
    // Git lists a worktree by its real path (macOS's temporary folder is behind a link).
    return fs.realpath(worktree)
  }

  /** The list, with the worktrees made here recorded as managed Workspaces of the project. */
  function inventory(managed: readonly string[]) {
    const layer = Layer.mergeAll(
      Layer.succeed(
        SettingsService,
        fromPartial({
          get: () => Effect.succeed({ ...DEFAULT_SETTINGS, projectPath: repository }),
        }),
      ),
      Layer.succeed(
        SessionWorkspaceResourceRepository,
        fromPartial({
          listManagedWorktreeRemovalCandidates: () =>
            Effect.succeed(
              managed.map((workingPath) => ({
                id: workingPath,
                projectPath: repository,
                workingPath,
              })),
            ),
        }),
      ),
      Layer.succeed(
        GitWorktreeService,
        fromPartial({
          list: (projectPath: string) => Effect.promise(() => listGitWorktrees(projectPath)),
          countUncommittedChanges: (worktreePath: string) =>
            Effect.promise(() => countUncommittedChanges(worktreePath)),
          countUnpublishedCommits: (worktreePath: string) =>
            Effect.promise(() => countUnpublishedCommits(worktreePath)),
          checkSubmoduleRemoval: (worktreePath: string) =>
            Effect.promise(() => submoduleRemovalRefusal(worktreePath)),
        }),
      ),
    )
    const provided = listWorktreeInventory().pipe(Effect.provide(layer))
    return Effect.runPromise(
      fromAny<Effect.Effect<Effect.Success<typeof provided>, Error>, typeof provided>(provided),
    )
  }

  async function removalRefusal(worktree: string) {
    const removed = await removeGitWorktree(repository, { path: worktree })
    return removed.ok ? null : removed.message
  }

  it(
    'needs a decision for a submodule whose commits are on no remote, as Remove refuses it',
    async () => {
      const worktree = await worktreeWithSubmodule('unpushed')
      await commitInSubmodule(path.join(worktree, 'lib'), 'two\n')
      // The project records the new commit and is pushed: only the submodule holds the work.
      await gitAsTester(worktree, ['commit', '--quiet', '--all', '-m', 'move lib'])
      await git(worktree, ['push', '--quiet', 'origin', 'unpushed'])

      const entry = (await inventory([worktree])).entries.find((listed) => listed.path === worktree)

      const refusal = await removalRefusal(worktree)
      expect(refusal).toBe(
        "Submodule lib has commits that are not on its remote's branches, some possibly only in its reflog. Push the ones you want to keep, or force-remove to discard them.",
      )
      expect(entry).toMatchObject({
        uncommittedChangeCount: 0,
        unpublishedCommitCount: 0,
        group: 'decide',
        attention: expect.arrayContaining([{ kind: 'submodule-work', message: refusal }]),
      })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'needs a decision for changes in a submodule that the status of the project hides',
    async () => {
      const worktree = await worktreeWithSubmodule('hidden')
      await git(repository, ['config', 'submodule.lib.ignore', 'all'])
      await fs.writeFile(path.join(worktree, 'lib', 'lib.txt'), 'edited\n')

      const entry = (await inventory([worktree])).entries.find((listed) => listed.path === worktree)

      // The row names the submodule: the project's own status, which the count reads, is clean.
      const refusal = await removalRefusal(worktree)
      expect(refusal).toBe(
        'Submodule lib has uncommitted changes. Commit and push them, or force-remove to discard them.',
      )
      expect(entry).toMatchObject({
        uncommittedChangeCount: 0,
        group: 'decide',
        attention: expect.arrayContaining([{ kind: 'submodule-work', message: refusal }]),
      })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  /*
   * QA round 17: in the default Git config the project's status lists a submodule with changes
   * inside it as one changed entry, so the row read "1 uncommitted change" and its Discard &
   * remove did not say the submodule's repository goes too. The row now names the submodule.
   */
  it(
    'names the submodule whose files changed, in the default Git config',
    async () => {
      const worktree = await worktreeWithSubmodule('default-config')
      await fs.writeFile(path.join(worktree, 'lib', 'lib.txt'), 'edited\n')

      const entry = (await inventory([worktree])).entries.find((listed) => listed.path === worktree)

      expect(await removalRefusal(worktree)).toBe(IN_SUBMODULE)
      expect(entry).toMatchObject({
        uncommittedChangeCount: 0,
        group: 'decide',
        attention: [{ kind: 'submodule-work', message: IN_SUBMODULE }],
      })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'names the submodule beside the changes of the worktree itself',
    async () => {
      const worktree = await worktreeWithSubmodule('both')
      await fs.writeFile(path.join(worktree, 'lib', 'lib.txt'), 'edited\n')
      await fs.writeFile(path.join(worktree, 'own.txt'), 'mine\n')

      const entry = (await inventory([worktree])).entries.find((listed) => listed.path === worktree)

      expect(entry).toMatchObject({
        uncommittedChangeCount: 1,
        group: 'decide',
        attention: [
          { kind: 'uncommitted-changes', count: 1 },
          { kind: 'submodule-work', message: IN_SUBMODULE },
        ],
      })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'keeps a worktree whose submodule holds nothing of its own safe, and Remove removes it',
    async () => {
      const worktree = await worktreeWithSubmodule('clean')

      const entry = (await inventory([worktree])).entries.find((listed) => listed.path === worktree)

      expect(entry).toMatchObject({ group: 'safe', attention: [] })
      await expect(removalRefusal(worktree)).resolves.toBeNull()
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
