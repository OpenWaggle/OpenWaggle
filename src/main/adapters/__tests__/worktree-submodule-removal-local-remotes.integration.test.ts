import fs from 'node:fs/promises'
import { hostname } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { git, REAL_GIT_TEST_TIMEOUT_MS } from './workspace-handoff-git.test-support'
import {
  commitIn,
  commitX,
  expectRemoved,
  expectXKept,
  ignoreInA,
  type Place,
  UNPUSHED,
  unreached,
  worktreeWithA,
} from './worktree-submodule-removal-origin.test-support'
import {
  expectKept,
  fakeSsh,
  gitDirOf,
  type RemovalFixture,
  viaNetwork,
} from './worktree-submodule-removal.test-support'

/*
 * Short review 2 of #610. A remote counts only when it is configured and every URL it fetches
 * from reaches another machine; a fetch or pull takes away what it brought only when the
 * repository it names is such a remote (ADR 0060). A folder here, under any name or path, is not
 * a remote, so what came from it is the person's: each row below keeps a worktree that the
 * classification of fetch paths before this removed, and the last row is the control.
 */
describe('removing a worktree whose submodule fetched from a folder or from this machine', () => {
  let fixture: RemovalFixture | null = null

  afterEach(async () => {
    if (fixture) await fs.rm(fixture.temporaryRoot, { recursive: true, force: true })
    fixture = null
  })

  it(
    'keeps it when a fetch by path from another clone brought a tip the clone then dropped',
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

      await expectXKept(made.fixture, submodule, tip)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it.each([
    [
      'a link and then .., which Git follows before going up',
      async ({ submodule, root }: Place) => {
        const link = path.join(root, 'into-refs')
        await fs.symlink(path.join(await gitDirOf(submodule), 'refs'), link)
        return `${link}/..`
      },
    ],
    [
      'an ignored relative path with a space, which the reflog splits',
      async ({ submodule }: Place) => {
        await ignoreInA(submodule, 'links/')
        await fs.mkdir(path.join(submodule, 'links'))
        await fs.symlink(submodule, path.join(submodule, 'links', 'my repo'))
        return 'links/my repo'
      },
    ],
    [
      // Short review 3 of #610 (S3): logged as `fetch origin copy main:…`, `origin` and a refspec.
      'a path with a space whose first word is a remote name',
      async ({ submodule }: Place) => {
        await ignoreInA(submodule, 'origin copy')
        await fs.symlink(submodule, path.join(submodule, 'origin copy'))
        return 'origin copy'
      },
    ],
  ])(
    'keeps it when a fetch from %s put X on origin/main',
    async (_, spelling) => {
      const made = await worktreeWithA()
      fixture = made.fixture
      const { submodule } = made
      const x = await commitX(submodule)
      const source = await spelling({ submodule, root: made.fixture.temporaryRoot })
      await git(submodule, ['fetch', '--quiet', source, 'main:refs/remotes/origin/main'])
      await git(submodule, ['reset', '--quiet', '--hard', 'HEAD~1'])
      await git(submodule, ['fetch', '--quiet', 'origin'])
      await expect(unreached(submodule)).resolves.toBe(x)

      await expectXKept(made.fixture, submodule, x)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it.each(['wt', './wt', 'wt/'])(
    'keeps it when X came from a linked worktree of its repository at %s, since removed',
    async (spelling) => {
      const made = await worktreeWithA()
      fixture = made.fixture
      const { submodule } = made
      await ignoreInA(submodule, 'wt/')
      const x = await commitX(submodule)
      await git(submodule, ['worktree', 'add', '--quiet', '--detach', 'wt'])
      await git(submodule, ['fetch', '--quiet', spelling, 'main:refs/remotes/origin/main'])
      await git(submodule, ['worktree', 'remove', 'wt'])
      await git(submodule, ['reset', '--quiet', '--hard', 'HEAD~1'])
      await git(submodule, ['fetch', '--quiet', 'origin'])
      await expect(unreached(submodule)).resolves.toBe(x)

      await expectXKept(made.fixture, submodule, x)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'keeps it when a remote that was here, since removed, put X on origin/main',
    async () => {
      const made = await worktreeWithA()
      fixture = made.fixture
      const { submodule } = made
      const x = await commitX(submodule)
      await git(submodule, ['remote', 'add', 'self', '.'])
      await git(submodule, ['fetch', '--quiet', 'self', 'main:refs/remotes/origin/main'])
      await git(submodule, ['remote', 'remove', 'self'])
      await git(submodule, ['reset', '--quiet', '--hard', 'HEAD~1'])
      await git(submodule, ['fetch', '--quiet', 'origin'])
      await expect(unreached(submodule)).resolves.toBe(x)

      await expectXKept(made.fixture, submodule, x)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // `git fetch` alone names no repository: the one it used is not recorded.
  it(
    'keeps it when a bare `git fetch` from origin while origin was here put X on origin/main',
    async () => {
      const made = await worktreeWithA()
      fixture = made.fixture
      const { submodule } = made
      const x = await commitX(submodule)
      const network = await git(submodule, ['remote', 'get-url', 'origin'])
      await git(submodule, ['remote', 'set-url', 'origin', '.'])
      await git(submodule, ['config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*'])
      await git(submodule, ['fetch', '--quiet'])
      await git(submodule, ['remote', 'set-url', 'origin', network])
      await expect(git(submodule, ['rev-parse', 'origin/main'])).resolves.toBe(x)
      await git(submodule, ['reset', '--quiet', '--hard', 'HEAD~1'])
      await git(submodule, ['fetch', '--quiet', 'origin'])
      await expect(unreached(submodule)).resolves.toBe(x)

      await expectXKept(made.fixture, submodule, x)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Short review 3 of #610 (S2): a push wrote origin/keep, but it went to a folder here.
  it(
    'keeps it when X was pushed to a pushurl that is a folder here, the fetch URL elsewhere',
    async () => {
      const made = await worktreeWithA()
      fixture = made.fixture
      const { submodule } = made
      const pushedTo = path.join(made.fixture.temporaryRoot, 'pushed-to.git')
      await git(made.fixture.temporaryRoot, ['init', '--quiet', '--bare', pushedTo])
      await git(submodule, ['config', 'remote.origin.pushurl', pushedTo])
      await git(submodule, ['switch', '--quiet', 'main'])
      await git(submodule, ['switch', '--quiet', '-c', 'keep'])
      await commitIn(submodule, 'my work X\n')
      const x = await git(submodule, ['rev-parse', 'HEAD'])
      await git(submodule, ['push', '--quiet', 'origin', 'keep'])
      await expect(git(submodule, ['rev-parse', 'origin/keep'])).resolves.toBe(x)
      await git(submodule, ['switch', '--quiet', 'main'])

      await expectXKept(made.fixture, submodule, x)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Classification only: no SSH server is asked.
  it.each([
    'ssh://localhost',
    'ssh://127.0.0.1',
    'ssh://127.1',
    'ssh://[::1]',
    'localhost:',
    `ssh://${hostname()}`,
  ])(
    'keeps a clean one whose origin is this machine through %s',
    async (prefix) => {
      const made = await worktreeWithA()
      fixture = made.fixture
      const { submodule } = made
      await git(submodule, ['remote', 'set-url', 'origin', `${prefix}${made.origin}`])
      await expect(unreached(submodule)).resolves.toBe('')

      await expectKept(made.fixture, UNPUSHED, [made.fixture.worktree])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // The control: a fetch from a remote on another machine still takes away the tip it rewrote.
  it(
    'removes it when a fetch from a configured remote elsewhere brought a tip it then dropped',
    async () => {
      const made = await worktreeWithA()
      fixture = made.fixture
      const { submodule } = made
      const up = path.join(made.fixture.temporaryRoot, 'up')
      await git(made.fixture.temporaryRoot, ['clone', '--quiet', made.origin, up])
      await commitIn(up, 'up 1\n')
      const tip = await git(up, ['rev-parse', 'HEAD'])
      await git(submodule, ['remote', 'add', 'up', up])
      await viaNetwork(submodule, 'up', up, await fakeSsh(made.fixture.temporaryRoot))
      await git(submodule, ['fetch', '--quiet', 'up'])
      await git(up, ['reset', '--quiet', '--hard', 'HEAD~1'])
      await git(submodule, ['fetch', '--quiet', 'up'])
      await expect(unreached(submodule)).resolves.toBe(tip)

      await expectRemoved(made.fixture)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
