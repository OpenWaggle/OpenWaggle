import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { git, REAL_GIT_TEST_TIMEOUT_MS } from './workspace-handoff-git.test-support'
import {
  commitIn,
  expectRemoved,
  UNPUSHED,
  worktreeWithA,
} from './worktree-submodule-removal-origin.test-support'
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

/** Where a spelling's fetch runs from, and the folder the test may make links in. */
interface Place {
  readonly submodule: string
  readonly root: string
}

/** A link at `root/name` to the submodule's folder, and its path. */
async function linkTo(place: Place, name: string) {
  const link = path.join(place.root, name)
  await fs.symlink(place.submodule, link)
  return link
}

/*
 * Every way of naming the submodule's own repository a fetch can be given (short review 1 of
 * #610, P0: `git fetch .git` was taken for a remote). Each is "here", or cannot be told apart from
 * it, so its entry takes nothing away.
 */
const SPELLINGS: readonly (readonly [string, (place: Place) => Promise<string> | string])[] = [
  ['.git, its .git file', () => '.git'],
  ['./', () => './'],
  ['.git/', () => '.git/'],
  ['../A', () => '../A'],
  ['its absolute path', ({ submodule }) => submodule],
  ['its absolute path with a trailing slash', ({ submodule }) => `${submodule}/`],
  ['a path through a link', (place) => linkTo(place, 'link')],
  ['its Git directory', ({ submodule }) => gitDirOf(submodule)],
  ['a file:// URL', ({ submodule }) => pathToFileURL(submodule).href],
  ['a file://localhost URL', ({ submodule }) => `file://localhost${submodule}`],
  [
    'a file:// URL with a host, which Git ignores',
    ({ submodule }) => `file://elsewhere${submodule}`,
  ],
  ['~/link', async (place) => (await linkTo(place, 'link')) && '~/link'],
  ['a path with a space', async (place) => linkTo(place, 'my repo')],
  [
    'a linked worktree of its repository',
    async ({ submodule, root }) => {
      const side = path.join(root, 'side')
      await git(submodule, ['worktree', 'add', '--quiet', '--detach', side])
      return side
    },
  ],
]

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
    ['its .git file', () => '.git'],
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

  it.each(SPELLINGS)(
    'keeps it when a fetch from %s put X on origin/main and a fetch forced it back',
    async (_, spelling) => {
      const made = await worktreeWithA()
      fixture = made.fixture
      const { submodule } = made
      const root = made.fixture.temporaryRoot
      // `~` is the home folder, for Git and for the check alike.
      vi.stubEnv('HOME', root)
      try {
        const x = await commitX(submodule)
        const source = await spelling({ submodule, root })
        await git(submodule, ['fetch', '--quiet', source, 'main:refs/remotes/origin/main'])
        await git(submodule, ['reset', '--quiet', '--hard', 'HEAD~1'])
        await git(submodule, ['fetch', '--quiet', 'origin'])
        await expect(unreached(submodule)).resolves.toBe(x)

        await expectXKept(made.fixture, submodule, x)
      } finally {
        vi.unstubAllEnvs()
      }
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The control: a fetch from another repository, by a relative path, still takes its tip away.
  it(
    'removes it when a fetch from another clone by its path brought a tip the clone rewrote',
    async () => {
      const made = await worktreeWithA()
      fixture = made.fixture
      const { submodule } = made
      const up = path.join(made.fixture.temporaryRoot, 'up')
      await git(made.fixture.temporaryRoot, ['clone', '--quiet', made.origin, up])
      await commitIn(up, 'up 1\n')
      const tip = await git(up, ['rev-parse', 'HEAD'])
      const relative = path.relative(submodule, up)
      await git(submodule, ['fetch', '--quiet', relative, 'main:refs/remotes/origin/main'])
      await git(submodule, ['fetch', '--quiet', 'origin'])
      await expect(unreached(submodule)).resolves.toBe(tip)

      await expectRemoved(made.fixture)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Short review 1 of #610 (P3): for remote `team/x`, `team/HEAD` was left out, not its own HEAD.
  it(
    'keeps it when `git fetch .` put X on a branch of a remote whose name holds a slash',
    async () => {
      const made = await worktreeWithA()
      fixture = made.fixture
      const { submodule } = made
      await git(submodule, ['remote', 'add', 'team/x', made.origin])
      await git(submodule, ['fetch', '--quiet', 'team/x'])
      const head = ['refs/remotes/team/x/HEAD', 'refs/remotes/team/x/main']
      await git(submodule, ['symbolic-ref', ...head])
      const x = await commitX(submodule)
      await git(submodule, ['fetch', '--quiet', '.', 'main:refs/remotes/team/x/main'])
      await git(submodule, ['reset', '--quiet', '--hard', 'HEAD~1'])
      await expect(git(submodule, ['rev-parse', 'team/x/HEAD'])).resolves.toBe(x)

      await expectXKept(made.fixture, submodule, x)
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
