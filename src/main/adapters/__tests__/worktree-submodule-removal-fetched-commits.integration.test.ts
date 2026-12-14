import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { git, gitAsTester, REAL_GIT_TEST_TIMEOUT_MS } from './workspace-handoff-git.test-support'
import {
  commitIn,
  expectRemoved,
  UNPUSHED,
  worktreeWithA,
} from './worktree-submodule-removal-origin.test-support'
import {
  expectKept,
  fakeSsh,
  gitDirOf,
  type RemovalFixture,
  viaNetwork,
} from './worktree-submodule-removal.test-support'

/** The origin rewrites branch `bot` (a bot's force push); the submodule's next fetch sees it. */
async function rewriteBot(origin: string) {
  await git(origin, ['switch', '--quiet', 'bot'])
  await fs.writeFile(path.join(origin, 'lib.txt'), 'bot 2\n')
  await gitAsTester(origin, ['commit', '--quiet', '--amend', '--all', '-m', 'bot 2'])
  await git(origin, ['switch', '--quiet', 'main'])
}

async function makeBot(origin: string) {
  await git(origin, ['switch', '--quiet', '-c', 'bot'])
  await commitIn(origin, 'bot 1\n')
  await git(origin, ['switch', '--quiet', 'main'])
}

const UNREADABLE = 'Its submodules could not be checked, so removing it could lose their work.'

/** The commits no remote-tracking branch reaches, reflogs included: the quick look's answer. */
const unreached = (submodule: string) =>
  git(submodule, ['rev-list', '--all', '--reflog', '--not', '--remotes'])

/*
 * Review rounds 7 and 8 of #610 (A-P2, then A-P1). Removal keeps a worktree whose submodule holds
 * commits no remote-tracking branch reaches, reflogs included, and takes away only what provably
 * came from the remote: the new value of a remote-tracking reflog entry a fetch wrote. What a push
 * from here wrote still counts, even after a fetch went past it.
 */
describe('removing a worktree whose submodule holds commits the remote rewrote', () => {
  let fixture: RemovalFixture | null = null

  afterEach(async () => {
    if (fixture) await fs.rm(fixture.temporaryRoot, { recursive: true, force: true })
    fixture = null
  })

  it(
    'removes it when a fetch brought the old tip of a branch the remote rewrote',
    async () => {
      const made = await worktreeWithA()
      fixture = made.fixture
      await makeBot(made.origin)
      await git(made.submodule, ['fetch', '--quiet', 'origin'])
      const old = await git(made.submodule, ['rev-parse', 'origin/bot'])
      await rewriteBot(made.origin)
      await git(made.submodule, ['fetch', '--quiet', 'origin'])
      await expect(unreached(made.submodule)).resolves.toBe(old)

      await expectRemoved(made.fixture)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  /*
   * Review round 9 of #610 (A, R1). When a fetch creates a remote's HEAD, Git 2.48 and later log
   * it with the bare message `fetch`, naming the branch's tip then. Missed by the fetch messages,
   * it was asked again as a push and kept the worktree once the remote rewrote that tip.
   */
  it(
    "removes it when only the bare fetch entry of a remote's HEAD names the rewritten tip",
    async () => {
      const made = await worktreeWithA()
      fixture = made.fixture
      const up = path.join(made.fixture.temporaryRoot, 'up')
      await git(made.fixture.temporaryRoot, ['clone', '--quiet', made.origin, up])
      await commitIn(up, 'up 1\n')
      await git(made.submodule, ['remote', 'add', 'up', up])
      await viaNetwork(made.submodule, 'up', up, await fakeSsh(made.fixture.temporaryRoot))
      await git(made.submodule, ['config', 'remote.up.followRemoteHEAD', 'never'])
      await git(made.submodule, ['fetch', '--quiet', 'up'])
      const old = await git(made.submodule, ['rev-parse', 'up/main'])
      // As Git 2.48 and later write it, whichever Git runs the test.
      const head = ['refs/remotes/up/HEAD', 'refs/remotes/up/main']
      await git(made.submodule, ['symbolic-ref', '-m', 'fetch', ...head])
      await gitAsTester(up, ['commit', '--quiet', '--amend', '-m', 'up 1 amended'])
      await git(made.submodule, ['fetch', '--quiet', 'up'])
      await expect(unreached(made.submodule)).resolves.toBe(old)
      const logged = await fs.readFile(
        path.join(await gitDirOf(made.submodule), 'logs', 'refs', 'remotes', 'up', 'HEAD'),
        'utf8',
      )
      expect(
        logged
          .trim()
          .split('\n')
          .map((line) => line.split('\t')[1]),
      ).toEqual(['fetch'])

      await expectRemoved(made.fixture)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  /*
   * Short review 1 of #610 (P3). When the remotes or their reflogs could not be read, a clean
   * submodule was kept with "has commits that are not on its remote's branches", which was not
   * so: the worktree is kept, as one whose submodules could not be checked.
   */
  it(
    'keeps a clean one whose remote-tracking reflogs cannot be read, saying it could not check',
    async () => {
      const made = await worktreeWithA()
      fixture = made.fixture
      await expect(unreached(made.submodule)).resolves.toBe('')
      const logs = path.join(await gitDirOf(made.submodule), 'logs', 'refs', 'remotes')
      await fs.rm(logs, { recursive: true, force: true })
      await fs.writeFile(logs, 'not a folder\n')

      await expectKept(made.fixture, UNREADABLE, [made.fixture.worktree])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Short review 2 of #610 (P3): with the look failing too, the sentence was the commits one.
  it(
    'keeps one whose look fails and whose remote-tracking reflogs cannot be read, saying so',
    async () => {
      const made = await worktreeWithA()
      fixture = made.fixture
      const gitDir = await gitDirOf(made.submodule)
      const logs = path.join(gitDir, 'logs', 'refs', 'remotes')
      await fs.rm(logs, { recursive: true, force: true })
      await fs.writeFile(logs, 'not a folder\n')
      // A branch naming a commit that is not there: `rev-list --all` fails.
      await fs.writeFile(path.join(gitDir, 'refs', 'heads', 'broken'), `${'1'.repeat(40)}\n`)
      await expect(unreached(made.submodule)).rejects.toThrow()

      await expectKept(made.fixture, UNREADABLE, [made.fixture.worktree])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  /*
   * Short review 3 of #610 (P3): only `git remote -v` fails, on a `url` with no value, which Git
   * rejects only where it reads remotes; the look and the status run clean.
   */
  it(
    'keeps one whose remotes alone cannot be read, saying so',
    async () => {
      const made = await worktreeWithA()
      fixture = made.fixture
      const config = path.join(await gitDirOf(made.submodule), 'config')
      await fs.appendFile(config, '[remote "broken"]\n\turl\n')
      await expect(git(made.submodule, ['remote', '-v'])).rejects.toThrow()
      await expect(unreached(made.submodule)).resolves.toBe('')

      await expectKept(made.fixture, UNREADABLE, [made.fixture.worktree])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  /*
   * Short review 2 of #610: only a remote on another machine counts (ADR 0060). A remote that is a
   * folder here, even another clone, may hold the person's own work in a folder that can go, so
   * the tip it sent counts as theirs: the cost of the rule, stricter than Git.
   */
  it(
    'keeps it when the remote that rewrote the tip a fetch brought is a folder here',
    async () => {
      const made = await worktreeWithA()
      fixture = made.fixture
      await git(made.submodule, ['remote', 'set-url', 'origin', made.origin])
      await makeBot(made.origin)
      await git(made.submodule, ['fetch', '--quiet', 'origin'])
      const old = await git(made.submodule, ['rev-parse', 'origin/bot'])
      await rewriteBot(made.origin)
      await git(made.submodule, ['fetch', '--quiet', 'origin'])
      await expect(unreached(made.submodule)).resolves.toBe(old)

      await expectKept(made.fixture, UNPUSHED, [made.fixture.worktree])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Kept, a known limit: a clone writes the remote-tracking branches with no reflog entry.
  it(
    'keeps it when the old tip came with the clone',
    async () => {
      const made = await worktreeWithA({ prepare: makeBot })
      fixture = made.fixture
      const old = await git(made.submodule, ['rev-parse', 'origin/bot'])
      await rewriteBot(made.origin)
      await git(made.submodule, ['fetch', '--quiet', 'origin'])
      await expect(unreached(made.submodule)).resolves.toBe(old)
      const logged = await fs.readFile(
        path.join(await gitDirOf(made.submodule), 'logs', 'refs', 'remotes', 'origin', 'bot'),
        'utf8',
      )
      expect(logged.trim().split('\n')).toHaveLength(1)
      expect(logged.startsWith(old)).toBe(true)

      await expectKept(made.fixture, UNPUSHED, [made.fixture.worktree])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it.each([
    ['the teammate rewrote it', false],
    ['a fetch brought a teammate commit on top before they rewrote it', true],
  ])(
    'keeps it while a commit the person pushed is gone from the remote: %s',
    async (_shape, builtOn) => {
      const made = await worktreeWithA()
      fixture = made.fixture
      const { origin, submodule } = made
      const pinned = await git(submodule, ['rev-parse', 'HEAD'])
      await git(submodule, ['switch', '--quiet', '-c', 'mine'])
      await commitIn(submodule, 'mine\n')
      const mine = await git(submodule, ['rev-parse', 'HEAD'])
      await git(submodule, ['push', '--quiet', 'origin', 'HEAD:feature'])
      if (builtOn) {
        await git(origin, ['switch', '--quiet', 'feature'])
        await commitIn(origin, 'teammate\n')
        await git(origin, ['switch', '--quiet', 'main'])
        await git(submodule, ['fetch', '--quiet', 'origin'])
      }
      await git(origin, ['switch', '--quiet', '-C', 'feature', 'main'])
      await commitIn(origin, 'rewritten\n')
      await git(origin, ['switch', '--quiet', 'main'])
      await git(submodule, ['fetch', '--quiet', 'origin'])
      await git(submodule, ['switch', '--quiet', '--detach', pinned])
      await git(submodule, ['branch', '--quiet', '-D', 'mine'])
      await expect(unreached(submodule)).resolves.toContain(mine)

      await expectKept(made.fixture, UNPUSHED, [made.fixture.worktree])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Its reflogs are not files, so nothing is taken away: kept, as before the round 7 change.
  it(
    'keeps it when the repository keeps its refs in a reftable',
    async () => {
      const made = await worktreeWithA({ refFormat: 'reftable' })
      fixture = made.fixture
      await expect(git(made.submodule, ['rev-parse', '--show-ref-format'])).resolves.toBe(
        'reftable',
      )
      await makeBot(made.origin)
      await git(made.submodule, ['fetch', '--quiet', 'origin'])
      await rewriteBot(made.origin)
      await git(made.submodule, ['fetch', '--quiet', 'origin'])
      await expect(unreached(made.submodule)).resolves.not.toBe('')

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
