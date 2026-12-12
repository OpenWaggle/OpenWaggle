import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { removeGitWorktree } from '../git/worktree'
import {
  createHandoffRepository,
  git,
  gitAsTester,
  REAL_GIT_TEST_TIMEOUT_MS,
} from './workspace-handoff-git.test-support'
import {
  exists,
  expectKept,
  FROM_A_FOLDER,
  originRepository,
  type RemovalFixture,
} from './worktree-submodule-removal.test-support'

const UNPUSHED =
  "Submodule A has commits that are not on its remote's branches, some possibly only in its reflog. Push the ones you want to keep, or force-remove to discard them."

/** Commits an edit of `f.txt` in `folder` as the tester. */
async function commitIn(folder: string, content: string) {
  await fs.writeFile(path.join(folder, 'lib.txt'), content)
  await gitAsTester(folder, ['commit', '--quiet', '--all', '-m', content.trim()])
}

/**
 * A project with submodule A from `origin`, committed, and a worktree of it on branch `other`.
 * `prepare` runs on the origin after the submodule is added and before the worktree checks it out.
 */
async function worktreeWithA(input: {
  readonly url?: (origin: string) => string
  readonly shallow?: boolean
  /** Commits made on the origin before the submodule is added at its tip. */
  readonly before?: readonly string[]
  readonly prepare?: (origin: string) => Promise<unknown>
}) {
  const { temporaryRoot, repository } = await createHandoffRepository()
  const origin = await originRepository(temporaryRoot, 'A')
  for (const content of input.before ?? []) await commitIn(origin, content)
  const url = input.url ? input.url(origin) : origin
  await git(repository, [...FROM_A_FOLDER, 'submodule', 'add', '--quiet', url, 'A'])
  if (input.shallow) {
    await git(repository, ['config', '-f', '.gitmodules', 'submodule.A.shallow', 'true'])
    await git(repository, ['add', '.gitmodules'])
  }
  await git(repository, ['commit', '--quiet', '-m', 'add A'])
  await input.prepare?.(origin)
  const worktree = path.join(temporaryRoot, 'worktree')
  await git(repository, ['worktree', 'add', '--quiet', '-b', 'other', worktree, 'HEAD'])
  await git(worktree, [...FROM_A_FOLDER, 'submodule', 'update', '--quiet', '--init'])
  const fixture: RemovalFixture = { temporaryRoot, repository, worktree }
  return { fixture, origin, submodule: path.join(worktree, 'A') }
}

/*
 * Review round 7 of #610 (A-P2). Removal keeps a worktree whose submodule holds commits no
 * remote-tracking branch reaches, reflogs included. That counted commits the remote sent as the
 * person's own, so clean submodules were kept for good with "Push them", which cannot be done: an
 * old tip a remote-tracking branch's reflog still names after the remote rewrote the branch, and
 * the commit a shallow submodule is pinned to below its branch's tip. Only the reflogs of HEAD,
 * the branches and the stash count now, and a shallow repository's cut commits do not.
 */
describe('removing a worktree whose submodule holds commits the remote sent', () => {
  let fixture: RemovalFixture | null = null

  afterEach(async () => {
    if (fixture) await fs.rm(fixture.temporaryRoot, { recursive: true, force: true })
    fixture = null
  })

  const removed = async (made: RemovalFixture) => {
    const result = await removeGitWorktree(made.repository, { path: made.worktree })
    expect(result, result.message).toMatchObject({ ok: true })
    await expect(exists(made.worktree)).resolves.toBe(false)
  }

  it(
    'removes it when only a remote-tracking branch reflog names a commit the remote rewrote',
    async () => {
      const made = await worktreeWithA({
        prepare: async (origin) => {
          await git(origin, ['switch', '--quiet', '-c', 'bot'])
          await commitIn(origin, 'bot 1\n')
          await git(origin, ['switch', '--quiet', 'main'])
        },
      })
      fixture = made.fixture
      await git(made.submodule, ['fetch', '--quiet', 'origin'])
      const old = await git(made.submodule, ['rev-parse', 'origin/bot'])
      await git(made.origin, ['switch', '--quiet', 'bot'])
      await fs.writeFile(path.join(made.origin, 'lib.txt'), 'bot 2\n')
      await gitAsTester(made.origin, ['commit', '--quiet', '--amend', '--all', '-m', 'bot 2'])
      await git(made.origin, ['switch', '--quiet', 'main'])
      await git(made.submodule, ['fetch', '--quiet', 'origin'])
      // The forced update's reflog entry still names the old tip, and nothing else reaches it.
      const reflogs = await git(made.submodule, [
        'rev-list',
        '--all',
        '--reflog',
        '--not',
        '--remotes',
      ])
      expect(reflogs).toBe(old)
      await expect(git(made.submodule, ['branch', '-r', '--contains', old])).resolves.toBe('')

      await removed(made.fixture)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Pinned to the origin's root, which has no parent to cut, or above it, which has.
  it.each([
    ['its first commit', []],
    ['a commit with history below it', ['zero\n', 'pinned\n']],
  ])(
    'removes it when a shallow submodule is pinned to %s below its branch tip',
    async (_pin, before) => {
      const made = await worktreeWithA({
        url: (origin) => pathToFileURL(origin).href,
        shallow: true,
        before,
        prepare: async (origin) => {
          await commitIn(origin, 'two\n')
          await git(origin, ['config', 'uploadpack.allowReachableSHA1InWant', 'true'])
        },
      })
      fixture = made.fixture
      const { submodule } = made
      await expect(git(submodule, ['rev-parse', '--is-shallow-repository'])).resolves.toBe('true')
      const pinned = await git(submodule, ['rev-parse', 'HEAD'])
      await expect(git(submodule, ['rev-parse', 'origin/main'])).resolves.not.toBe(pinned)
      await expect(git(submodule, ['branch', '-r', '--contains', pinned])).resolves.toBe('')

      await removed(made.fixture)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'keeps it while a commit of its own sits on top of a shallow pin',
    async () => {
      const made = await worktreeWithA({
        url: (origin) => pathToFileURL(origin).href,
        shallow: true,
        prepare: (origin) => git(origin, ['config', 'uploadpack.allowReachableSHA1InWant', 'true']),
      })
      fixture = made.fixture
      await expect(git(made.submodule, ['rev-parse', '--is-shallow-repository'])).resolves.toBe(
        'true',
      )
      await commitIn(made.submodule, 'mine\n')
      await git(made.submodule, ['switch', '--quiet', '--detach', 'origin/main'])
      await git(made.fixture.worktree, ['submodule', 'update', '--quiet'])

      await expectKept(made.fixture, UNPUSHED, [made.fixture.worktree])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Kept, a known limit: whether a tag came from a fetch is not recorded (ADR 0060).
  it(
    'keeps it while a commit only a tag reaches is checked out',
    async () => {
      const made = await worktreeWithA({
        prepare: async (origin) => {
          await git(origin, ['switch', '--quiet', '-c', 'release'])
          await commitIn(origin, 'release\n')
          await git(origin, ['tag', 'v1.0'])
          await git(origin, ['switch', '--quiet', 'main'])
          await git(origin, ['branch', '--quiet', '-D', 'release'])
        },
      })
      fixture = made.fixture
      await git(made.submodule, ['fetch', '--quiet', '--tags', 'origin'])
      await git(made.submodule, ['switch', '--quiet', '--detach', 'v1.0'])
      await git(made.fixture.worktree, ['add', 'A'])
      await gitAsTester(made.fixture.worktree, ['commit', '--quiet', '-m', 'A at v1.0'])

      await expectKept(made.fixture, UNPUSHED, [made.fixture.worktree])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
