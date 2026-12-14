import fs from 'node:fs/promises'
import path from 'node:path'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createHandoffRepository,
  git,
  gitAsTester,
  REAL_GIT_TEST_TIMEOUT_MS,
} from '../../adapters/__tests__/workspace-handoff-git.test-support'
import {
  exists,
  expectKept,
  prune,
  type RemovalFixture,
} from '../../adapters/__tests__/worktree-submodule-removal.test-support'
import {
  listGitWorktrees,
  removeGitWorktree,
  validateGitWorktreeRemoval,
} from '../../adapters/git/worktree'
import { submoduleRemovalRefusal } from '../../adapters/git/worktree-submodules'
import {
  countUncommittedChanges,
  countUnpublishedCommits,
} from '../../adapters/git/worktree-usage-git'
import { GitWorktreeService } from '../../ports/git-worktree-service'
import { SessionWorkspaceResourceRepository } from '../../ports/session-workspace-resource-repository'
import { SettingsService } from '../../services/settings-service'

const DAY_MS = 86_400_000
const ARCHIVED_DAYS_AGO = 60

// Every worktree's one Session was archived two months ago: Automatic removal finds it due.
vi.mock('../worktree-usage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../worktree-usage')>()),
  gatherWorktreeUsageFacts: () => Effect.succeed({ facts: {} }),
  usageOfWorktree: (worktreePath: string) => ({
    path: worktreePath,
    sessions: [
      {
        sessionId: 'session-1',
        title: 'Archived',
        archived: true,
        running: false,
        archivedAt: Date.now() - ARCHIVED_DAYS_AGO * DAY_MS,
      },
    ],
    blockers: [],
  }),
}))
vi.mock('../retained-workspace-preparation', () => ({
  listRetainedPreparation: () => Effect.succeed({ workspaces: [] }),
}))

const { listWorktreeInventory } = await import('../worktree-inventory')

const TRACKED =
  'Folder lib holds a Git repository of its own. Move it out of the worktree, or force-remove to discard it.'
const IGNORED =
  'Ignored folder build holds a Git repository of its own. Move it out of the worktree, or force-remove to discard it.'

/** Makes `folder` a repository of its own with one commit of `file` on a branch nowhere else. */
async function repositoryWithCommit(folder: string, file: string) {
  await git(folder, ['init', '--quiet', '-b', 'mine'])
  await git(folder, ['add', file])
  await gitAsTester(folder, ['commit', '--quiet', '-m', 'inner'])
  return git(folder, ['rev-parse', 'HEAD'])
}

/*
 * QA round 22 of #610 (D22-2). A worktree with no submodule whose tracked folder held a repository
 * with an unpushed branch was listed "Safe to remove", and Remove deleted the repository and its
 * commit: the tracked-folder and ignored-folder checks ran only for a worktree with submodules.
 * They now run for every worktree, before Git is asked, with or without submodules.
 */
describe('a worktree without submodules whose folder holds a repository of its own', () => {
  let temporaryRoot = ''
  let repository = ''

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    await fs.mkdir(path.join(repository, 'lib'))
    await fs.writeFile(path.join(repository, 'lib', 'lib.txt'), 'lib\n')
    await git(repository, ['add', 'lib'])
    await gitAsTester(repository, ['commit', '--quiet', '-m', 'lib as plain files'])
    // Pushed, so a worktree made from it has no commit that is on no remote.
    const origin = path.join(temporaryRoot, 'origin.git')
    await git(temporaryRoot, ['init', '--quiet', '--bare', '-b', 'main', origin])
    await git(repository, ['remote', 'add', 'origin', origin])
    await git(repository, ['push', '--quiet', 'origin', 'main'])
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  async function worktree(name: string) {
    const folder = path.join(temporaryRoot, name)
    await git(repository, ['worktree', 'add', '--quiet', '-b', name, folder, 'HEAD'])
    // Git lists a worktree by its real path (macOS's temporary folder is behind a link).
    const real = await fs.realpath(folder)
    const fixture: RemovalFixture = { temporaryRoot, repository, worktree: real }
    return fixture
  }

  /** The worktree's row in Settings > Worktrees, with Automatic removal on at 30 days. */
  async function row(worktreePath: string) {
    const layer = Layer.mergeAll(
      Layer.succeed(
        SettingsService,
        fromPartial({
          get: () =>
            Effect.succeed({
              ...DEFAULT_SETTINGS,
              projectPath: repository,
              automaticWorktreeRemoval: { enabled: true, archivedDays: 30 },
            }),
        }),
      ),
      Layer.succeed(
        SessionWorkspaceResourceRepository,
        fromPartial({
          listManagedWorktreeRemovalCandidates: () =>
            Effect.succeed([
              { id: worktreePath, projectPath: repository, workingPath: worktreePath },
            ]),
        }),
      ),
      Layer.succeed(
        GitWorktreeService,
        fromPartial({
          list: (projectPath: string) => Effect.promise(() => listGitWorktrees(projectPath)),
          countUncommittedChanges: (folder: string) =>
            Effect.promise(() => countUncommittedChanges(folder)),
          countUnpublishedCommits: (folder: string) =>
            Effect.promise(() => countUnpublishedCommits(folder)),
          checkSubmoduleRemoval: (folder: string) =>
            Effect.promise(() => submoduleRemovalRefusal(folder)),
        }),
      ),
    )
    const provided = listWorktreeInventory().pipe(Effect.provide(layer))
    const inventory = await Effect.runPromise(
      fromAny<Effect.Effect<Effect.Success<typeof provided>, Error>, typeof provided>(provided),
    )
    return inventory.entries.find((entry) => entry.path === worktreePath)
  }

  it(
    'keeps it when a folder it tracks files in holds a repository with an unpushed commit',
    async () => {
      const fixture = await worktree('wk')
      const inner = path.join(fixture.worktree, 'lib')
      // As after `cd lib && git init && git commit`: it commits the file lib tracks.
      const commit = await repositoryWithCommit(inner, 'lib.txt')
      await expect(git(fixture.worktree, ['status', '--porcelain'])).resolves.toBe('')

      expect(await row(fixture.worktree)).toMatchObject({
        group: 'decide',
        automaticRemoval: { kind: 'kept' },
      })
      await expectKept(fixture, TRACKED, [path.join(inner, '.git', 'HEAD')])
      await expect(git(inner, ['cat-file', '-t', commit])).resolves.toBe('commit')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'keeps it when an ignored folder holds a repository',
    async () => {
      const fixture = await worktree('ignored')
      await fs.appendFile(path.join(repository, '.git', 'info', 'exclude'), 'build/\n')
      const inner = path.join(fixture.worktree, 'build')
      await fs.mkdir(inner)
      await fs.writeFile(path.join(inner, 'inner.txt'), 'inner\n')
      const commit = await repositoryWithCommit(inner, 'inner.txt')
      await expect(git(fixture.worktree, ['status', '--porcelain'])).resolves.toBe('')

      expect(await row(fixture.worktree)).toMatchObject({
        group: 'decide',
        automaticRemoval: { kind: 'kept' },
      })
      await expectKept(fixture, IGNORED, [path.join(inner, '.git', 'HEAD')])
      await expect(git(inner, ['cat-file', '-t', commit])).resolves.toBe('commit')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  /*
   * Review round 9 of #610 (A, F4). A linked worktree of the project made in the worktree's
   * ignored `.worktrees/` folder, with an uncommitted edit, went with it: the ignored folder holds
   * no `.git` of its own, and `git status` of the outer worktree is clean.
   */
  it(
    'keeps it when a worktree of the project is inside it',
    async () => {
      const fixture = await worktree('outer')
      await fs.appendFile(path.join(repository, '.git', 'info', 'exclude'), '.worktrees/\n')
      const nested = path.join(fixture.worktree, '.worktrees', 'feature')
      await git(fixture.worktree, ['worktree', 'add', '--quiet', '-b', 'feature', nested])
      const edited = path.join(nested, 'lib', 'lib.txt')
      await fs.writeFile(edited, 'uncommitted edit\n')
      await expect(git(fixture.worktree, ['status', '--porcelain'])).resolves.toBe('')
      await expect(git(nested, ['status', '--porcelain'])).resolves.toBe('M lib/lib.txt')

      expect(await row(fixture.worktree)).toMatchObject({
        group: 'decide',
        automaticRemoval: { kind: 'kept' },
      })
      const sentence = `Worktree ${nested} is inside this one. Remove it first, or force-remove to discard it.`
      await expectKept(fixture, sentence, [edited])
      await expect(fs.readFile(edited, 'utf8')).resolves.toBe('uncommitted edit\n')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  /*
   * Review round 9 of #610 (A). With uncommitted changes too, Remove named the folder's
   * repository while validate and Settings named the changes first.
   */
  it(
    'names its uncommitted changes first in Remove, validate and Settings',
    async () => {
      const fixture = await worktree('both')
      await fs.appendFile(path.join(repository, '.git', 'info', 'exclude'), 'build/\n')
      const inner = path.join(fixture.worktree, 'build')
      await fs.mkdir(inner)
      await fs.writeFile(path.join(inner, 'inner.txt'), 'inner\n')
      await repositoryWithCommit(inner, 'inner.txt')
      await fs.writeFile(path.join(fixture.worktree, 'lib', 'lib.txt'), 'edited\n')

      const validated = await validateGitWorktreeRemoval(repository, { path: fixture.worktree })
      const removed = await removeGitWorktree(repository, { path: fixture.worktree })
      expect(validated).toMatchObject({ ok: false, code: 'dirty-worktree' })
      expect(removed).toEqual(validated)
      expect(removed.message).not.toContain('Ignored folder')
      const listed = await row(fixture.worktree)
      expect(listed?.attention.map((reason) => reason.kind)).toEqual([
        'uncommitted-changes',
        'submodule-work',
      ])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'still removes a clean one, from Settings, Automatic removal and a prune',
    async () => {
      const fixture = await worktree('clean')

      await expect(submoduleRemovalRefusal(fixture.worktree)).resolves.toBeNull()
      expect(await row(fixture.worktree)).toMatchObject({
        group: 'safe',
        automaticRemoval: { kind: 'due' },
      })
      await expect(prune(fixture)).resolves.toMatchObject({ status: 'ready-for-deletion' })
      await expect(exists(fixture.worktree)).resolves.toBe(false)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
