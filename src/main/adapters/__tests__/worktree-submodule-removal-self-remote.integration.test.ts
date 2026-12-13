import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { git, REAL_GIT_TEST_TIMEOUT_MS } from './workspace-handoff-git.test-support'
import { commitIn, UNPUSHED, worktreeWithA } from './worktree-submodule-removal-origin.test-support'
import {
  expectKept,
  gitDirOf,
  type RemovalFixture,
} from './worktree-submodule-removal.test-support'

/** The commits no remote-tracking branch reaches, reflogs included: the quick look's answer. */
const unreached = (submodule: string) =>
  git(submodule, ['rev-list', '--all', '--reflog', '--not', '--remotes'])

/** Commits X on A's `main`, which no remote has, and returns it. */
async function commitX(submodule: string) {
  await git(submodule, ['switch', '--quiet', 'main'])
  await commitIn(submodule, 'my work X\n')
  return git(submodule, ['rev-parse', 'HEAD'])
}

/** Removal keeps the worktree, and X is still in A's repository afterwards. */
async function expectXKept(fixture: RemovalFixture, submodule: string, x: string) {
  await expectKept(fixture, UNPUSHED, [path.join(await gitDirOf(submodule), 'HEAD')])
  await expect(git(submodule, ['cat-file', '-t', x])).resolves.toBe('commit')
}

/*
 * Review round 9 of #610 (A, N1b, N1o, N1d). A fetch from the submodule's own repository, by a
 * remote whose URL is that repository or by `git fetch .`, wrote the person's unpushed commit X to
 * a remote-tracking branch. Removal took that as the remote having X and deleted it. Such a fetch
 * is not a remote's: its refs leave the `--not` side, and its entries are not taken away.
 */
describe('removing a worktree whose submodule fetched from its own repository', () => {
  let fixture: RemovalFixture | null = null

  afterEach(async () => {
    if (fixture) await fs.rm(fixture.temporaryRoot, { recursive: true, force: true })
    fixture = null
  })

  // N1o, as a Git before 2.48 writes it: no `refs/remotes/self/HEAD` from the fetch.
  it.each([
    ['.', () => '.'],
    ['a relative path', () => '../A'],
    ['a file:// URL', (submodule: string) => pathToFileURL(submodule).href],
  ])(
    'keeps it when a remote whose URL is %s fetched X, which a reset then dropped',
    async (_, url) => {
      const made = await worktreeWithA()
      fixture = made.fixture
      const x = await commitX(made.submodule)
      await git(made.submodule, ['remote', 'add', 'self', url(made.submodule)])
      await git(made.submodule, ['config', 'remote.self.followRemoteHEAD', 'never'])
      await git(made.submodule, ['fetch', '--quiet', 'self'])
      await git(made.submodule, ['reset', '--quiet', '--hard', 'origin/main'])
      await git(made.submodule, ['fetch', '--quiet', 'self'])
      await expect(unreached(made.submodule)).resolves.toBe(x)
      const refs = await git(made.submodule, [
        'for-each-ref',
        '--format=%(refname)',
        'refs/remotes',
      ])
      expect(refs.split('\n')).not.toContain('refs/remotes/self/HEAD')

      await expectXKept(made.fixture, made.submodule, x)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // N1d: the remote-tracking branch of the remote that is here still names X.
  it(
    'keeps it when the branch of a remote that is here still names X',
    async () => {
      const made = await worktreeWithA()
      fixture = made.fixture
      const x = await commitX(made.submodule)
      await git(made.submodule, ['remote', 'add', 'self', '.'])
      await git(made.submodule, ['fetch', '--quiet', 'self'])
      await git(made.submodule, ['reset', '--quiet', '--hard', 'origin/main'])
      await git(made.submodule, ['switch', '--quiet', '--detach'])
      await expect(git(made.submodule, ['rev-parse', 'self/main'])).resolves.toBe(x)
      await expect(unreached(made.submodule)).resolves.toBe('')

      await expectXKept(made.fixture, made.submodule, x)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // N1b: `git fetch .` into origin's branch, which an ordinary fetch then forces back.
  it(
    'keeps it when `git fetch .` put X on origin/main and a fetch forced it back',
    async () => {
      const made = await worktreeWithA()
      fixture = made.fixture
      const x = await commitX(made.submodule)
      await git(made.submodule, ['fetch', '--quiet', '.', 'main:refs/remotes/origin/main'])
      await git(made.submodule, ['reset', '--quiet', '--hard', 'HEAD~1'])
      await git(made.submodule, ['fetch', '--quiet', 'origin'])
      await expect(unreached(made.submodule)).resolves.toBe(x)

      await expectXKept(made.fixture, made.submodule, x)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // N1b's shape before the ordinary fetch: origin/main still names X.
  it(
    'keeps it when `git fetch .` put X on origin/main and nothing moved it since',
    async () => {
      const made = await worktreeWithA()
      fixture = made.fixture
      const x = await commitX(made.submodule)
      await git(made.submodule, ['fetch', '--quiet', '.', 'main:refs/remotes/origin/main'])
      await git(made.submodule, ['reset', '--quiet', '--hard', 'HEAD~1'])
      await expect(git(made.submodule, ['rev-parse', 'origin/main'])).resolves.toBe(x)

      await expectXKept(made.fixture, made.submodule, x)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
