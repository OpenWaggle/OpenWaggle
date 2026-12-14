import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runGit } from '../git/run-git'
import { git, REAL_GIT_TEST_TIMEOUT_MS } from './workspace-handoff-git.test-support'
import {
  commitIn,
  expectRemoved,
  UNPUSHED,
  type WorktreeWithAInput,
  worktreeWithA,
} from './worktree-submodule-removal-origin.test-support'
import {
  expectKept,
  gitDirOf,
  type RemovalFixture,
} from './worktree-submodule-removal.test-support'

const HISTORY = ['zero\n', 'pinned\n']
const ABOVE = (count: number) => Array.from({ length: count }, (_, index) => `above ${index}\n`)

/** The commits A's shallow file lists: where a shallow fetch cut its history. */
async function shallowCut(submodule: string) {
  const listed = await fs.readFile(path.join(await gitDirOf(submodule), 'shallow'), 'utf8')
  return listed.trim().split('\n')
}

/**
 * Whether the parent `commit` names is in the repository. In a shallow one `<commit>~1` never
 * resolves past a cut, so the parent is read from the commit itself.
 */
async function hasParentOf(submodule: string, commit: string) {
  const raw = await git(submodule, ['log', '--pretty=raw', '--no-walk', commit])
  const parent = /^parent ([0-9a-f]+)$/mu.exec(raw)?.[1]
  if (parent === undefined) throw new Error(`${commit} names no parent.`)
  return (await runGit(submodule, ['cat-file', '-e', `${parent}^{commit}`])).code === 0
}

/*
 * Review rounds 7 and 8 of #610 (A-P2). A shallow submodule pinned below its branch's tip holds a
 * pin no remote-tracking branch reaches, as the history is cut. The commits the shallow file lists
 * and the parent each names past the cut came from the remote, and do not count. Round 8: a
 * parent the repository does not have no longer fails the look (`--ignore-missing` before
 * `--stdin`), which kept every `--depth 1` submodule with history below its pin.
 */
describe('removing a worktree whose submodule is shallow', () => {
  let fixture: RemovalFixture | null = null

  afterEach(async () => {
    if (fixture) await fs.rm(fixture.temporaryRoot, { recursive: true, force: true })
    fixture = null
  })

  const made = async (input: WorktreeWithAInput) => {
    const result = await worktreeWithA(input)
    fixture = result.fixture
    await expect(git(result.submodule, ['rev-parse', '--is-shallow-repository'])).resolves.toBe(
      'true',
    )
    return result
  }

  it.each([
    ['its first commit, one below the tip', [], 1],
    ['a commit with history, one below the tip', HISTORY, 1],
  ])(
    'removes it when submodule.A.shallow pins %s',
    async (_pin, before, above) => {
      const { submodule, fixture: worktree } = await made({
        shallow: true,
        before,
        after: ABOVE(above),
      })
      const pinned = await git(submodule, ['rev-parse', 'HEAD'])
      await expect(git(submodule, ['branch', '-r', '--contains', pinned])).resolves.toBe('')

      await expectRemoved(worktree)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Kept, a known limit: the pin is fetched by its ID with its history, so nothing marks it.
  it(
    'keeps it when submodule.A.shallow pins a commit two below the tip',
    async () => {
      const { submodule, fixture: worktree } = await made({
        shallow: true,
        before: HISTORY,
        after: ABOVE(2),
      })
      const pinned = await git(submodule, ['rev-parse', 'HEAD'])
      await expect(shallowCut(submodule)).resolves.not.toContain(pinned)

      await expectKept(worktree, UNPUSHED, [worktree.worktree])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it.each([0, 1, 2, 3])(
    'removes it when --depth 1 pins a commit with history %i below the tip',
    async (above) => {
      const { submodule, fixture: worktree } = await made({
        depthOne: true,
        before: HISTORY,
        after: ABOVE(above),
      })
      const pinned = await git(submodule, ['rev-parse', 'HEAD'])
      await expect(shallowCut(submodule)).resolves.toContain(pinned)
      // The pin's parent was not fetched: the look must pass it over.
      await expect(hasParentOf(submodule, pinned)).resolves.toBe(false)

      await expectRemoved(worktree)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  /*
   * QA round 22 of #610 (D22-1, Wl): `submodule update --init --depth 1` pinned at the first
   * commit while the tip is two above. The shallow file lists both, and the tip's parent is not
   * here: given as `^` on stdin, it failed the look until `--ignore-missing` came before `--stdin`
   * (Git 2.50.1, 2.53 and 2.56.1 alike: the option applies only to what is read after it).
   */
  it(
    'removes it when --depth 1 pins the first commit two below the tip',
    async () => {
      const { submodule, fixture: worktree } = await made({ depthOne: true, after: ABOVE(2) })
      const pinned = await git(submodule, ['rev-parse', 'HEAD'])
      const tip = await git(submodule, ['rev-parse', 'origin/main'])
      expect((await shallowCut(submodule)).toSorted()).toEqual([pinned, tip].toSorted())
      await expect(hasParentOf(submodule, tip)).resolves.toBe(false)

      await expectRemoved(worktree)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Short review 3 of #610 (S4): a folder here may have sent the shallow history and dropped it.
  it(
    'keeps it when --depth 1 pins the first commit two below the tip and origin is a folder here',
    async () => {
      const shallowA = await made({ depthOne: true, after: ABOVE(2) })
      const { submodule, fixture: worktree } = shallowA
      await git(submodule, ['remote', 'set-url', 'origin', shallowA.origin])
      const pinned = await git(submodule, ['rev-parse', 'HEAD'])
      await expect(shallowCut(submodule)).resolves.toContain(pinned)

      await expectKept(worktree, UNPUSHED, [worktree.worktree])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it.each([
    ['submodule.A.shallow', { shallow: true }],
    ['--depth 1', { depthOne: true, before: HISTORY, after: ABOVE(2) }],
  ])(
    'keeps it while a commit of its own sits on top of a pin made by %s',
    async (_how, input: WorktreeWithAInput) => {
      const { submodule, fixture: worktree } = await made(input)
      const pinned = await git(submodule, ['rev-parse', 'HEAD'])
      await commitIn(submodule, 'mine\n')
      await git(submodule, ['switch', '--quiet', '--detach', pinned])

      await expectKept(worktree, UNPUSHED, [worktree.worktree])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
