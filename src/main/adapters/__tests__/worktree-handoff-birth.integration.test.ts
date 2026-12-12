import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { captureWorkspaceHandoffSeed } from '../git/workspace-handoff-snapshot'
import { createGitWorktree } from '../git/worktree'
import { runGit } from '../git/run-git'
import { applyHandoffToNewWorktree } from '../git/worktree-handoff-birth'
import {
  addSubmodule,
  createHandoffRepository,
  git,
  REAL_GIT_TEST_TIMEOUT_MS,
  statusOf,
} from './workspace-handoff-git.test-support'

const BRANCH = 'ow/session-born'
const REMOVED = 'The new worktree was removed again, so the next send starts from a new one.'
const MISMATCH = 'Target Workspace did not match the handoff snapshot after apply.'
const NOT_PUT_BACK = 'The target Workspace could not be put back as it was before the apply'

/*
 * A Session's worktree that is born with a handoff waiting is made first and gets the handoff
 * next. When that apply was refused the worktree stayed, with its branch and whatever the apply
 * could not take back, and the next send began from it. It is removed again instead, while it
 * holds nothing but what the handoff wrote, and the refusal says which of the two happened.
 */
describe('a worktree born for a Workspace handoff whose apply is refused', () => {
  let temporaryRoot = ''
  let repository = ''
  let target = ''
  const at = (...names: string[]) => path.join(repository, ...names)
  /** Ignore rules of the repository and its worktrees that no commit holds. */
  const localIgnoreRules = () => at('.git', 'info', 'exclude')

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    target = path.join(temporaryRoot, 'target')
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /** The source's edit and new file, captured as the handoff that waits for the worktree. */
  async function captureSource() {
    await fs.writeFile(at('src', 'e.txt'), 'two\n')
    await fs.writeFile(at('private.txt'), 'private\n')
    return captureWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: repository,
      workspaceId: 'born',
    })
  }

  const hasBranch = async (projectPath: string, branch: string) =>
    (await runGit(projectPath, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]))
      .code === 0

  /** As the birth makes the worktree; answers what it hands the apply. */
  async function born(seed: Awaited<ReturnType<typeof captureSource>>) {
    let createdBranch = false
    const created = await createGitWorktree(
      repository,
      { path: target, branch: BRANCH, baseRef: seed.sourceHead },
      {
        withoutLfsDownloads: true,
        onBranch: (made) => {
          createdBranch = made
        },
      },
    )
    expect(created.ok).toBe(true)
    return {
      projectPath: repository,
      worktreePath: target,
      branch: BRANCH,
      createdBranch,
      sourceHead: seed.sourceHead,
      snapshotRef: seed.snapshotRef,
    }
  }

  /** The message the apply to the new worktree is refused with. */
  function refusalOf(worktree: Awaited<ReturnType<typeof born>>) {
    return applyHandoffToNewWorktree(worktree).then(
      () => 'applied',
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    )
  }

  async function worktreeIsGone() {
    await expect(fs.access(target)).rejects.toThrow()
    await expect(git(repository, ['worktree', 'list', '--porcelain'])).resolves.not.toContain(
      'target',
    )
  }

  // An ignore rule added after the capture: the check after the apply reads the target without
  // the new file. The apply takes its own writes back, and the worktree is as it was made.
  it(
    'removes the worktree and the branch made for it, and says so',
    async () => {
      const seed = await captureSource()
      const worktree = await born(seed)
      await fs.writeFile(localIgnoreRules(), 'private.txt\n')

      await expect(refusalOf(worktree)).resolves.toBe(`${MISMATCH} ${REMOVED}`)

      await worktreeIsGone()
      await expect(hasBranch(repository, BRANCH)).resolves.toBe(false)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'lets the next send be born and get the handoff',
    async () => {
      const seed = await captureSource()
      await fs.writeFile(localIgnoreRules(), 'private.txt\n')
      await refusalOf(await born(seed))
      await fs.writeFile(localIgnoreRules(), '')

      await expect(refusalOf(await born(seed))).resolves.toBe('applied')

      await expect(statusOf(target)).resolves.toBe(await statusOf(repository))
      await expect(fs.readFile(path.join(target, 'private.txt'), 'utf8')).resolves.toBe('private\n')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // A clean filter whose output changed since the capture: the apply cannot take back what it
  // wrote, so the worktree holds the handoff's two files when the apply gives up.
  it(
    'removes a worktree that holds what the apply could not take back',
    async () => {
      const ending = path.join(temporaryRoot, 'ending')
      await fs.writeFile(at('.git', 'info', 'attributes'), '*.sec filter=ending\n')
      await git(repository, ['config', 'filter.ending.clean', `cat - '${ending}'`])
      await fs.writeFile(ending, 'one\n')
      await fs.writeFile(at('n.sec'), 'a\n')
      const seed = await captureSource()
      const worktree = await born(seed)
      await fs.writeFile(ending, 'another\n')

      const refusal = await refusalOf(worktree)

      expect(refusal).toContain(NOT_PUT_BACK)
      expect(refusal.endsWith(` ${REMOVED}`)).toBe(true)
      await worktreeIsGone()
      await expect(hasBranch(repository, BRANCH)).resolves.toBe(false)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'keeps a branch that was there before the birth',
    async () => {
      const seed = await captureSource()
      await git(repository, ['branch', BRANCH, seed.sourceHead])
      const worktree = await born(seed)
      await fs.writeFile(localIgnoreRules(), 'private.txt\n')

      await expect(refusalOf(worktree)).resolves.toBe(`${MISMATCH} ${REMOVED}`)

      await worktreeIsGone()
      await expect(git(repository, ['rev-parse', BRANCH])).resolves.toBe(seed.sourceHead)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'keeps a worktree that holds a file the handoff did not bring, and names the file',
    async () => {
      const seed = await captureSource()
      const worktree = await born(seed)
      await fs.writeFile(path.join(target, 'mine.txt'), 'mine\n')
      await fs.writeFile(localIgnoreRules(), 'private.txt\n')

      const refusal = await refusalOf(worktree)

      expect(refusal).toContain(
        `The new worktree at ${target} was kept: It holds "mine.txt", which the handoff did not bring.`,
      )
      await expect(fs.readFile(path.join(target, 'mine.txt'), 'utf8')).resolves.toBe('mine\n')
      await expect(hasBranch(repository, BRANCH)).resolves.toBe(true)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // Git lists nothing of what is in the folder of a submodule that is not checked out.
  it(
    'keeps a worktree with a file in the folder of a submodule, and names the submodule',
    async () => {
      await addSubmodule({ temporaryRoot, repository })
      const seed = await captureSource()
      const worktree = await born(seed)
      await fs.writeFile(path.join(target, 'lib', 'mine.txt'), 'mine\n')
      await fs.writeFile(localIgnoreRules(), 'private.txt\n')

      const refusal = await refusalOf(worktree)

      expect(refusal).toContain(
        `The new worktree at ${target} was kept: The folder of its submodule "lib" is not empty.`,
      )
      await expect(fs.readFile(path.join(target, 'lib', 'mine.txt'), 'utf8')).resolves.toBe(
        'mine\n',
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // A filter of the person's that runs while the apply writes `n.sec`, and makes a commit there.
  it(
    'keeps a worktree a commit was made in while the handoff was applied',
    async () => {
      await fs.writeFile(at('.git', 'info', 'attributes'), '*.sec filter=meanwhile\n')
      await git(repository, ['config', 'filter.meanwhile.clean', 'cat'])
      await fs.writeFile(at('n.sec'), 'a\n')
      const seed = await captureSource()
      const worktree = await born(seed)
      const commit = `git -C '${target}' -c user.name=Tester -c user.email=tester@openwaggle.local commit -q --allow-empty -m meanwhile`
      await git(repository, ['config', 'filter.meanwhile.smudge', `cat; ${commit}`])
      await fs.writeFile(localIgnoreRules(), 'private.txt\n')

      const refusal = await refusalOf(worktree)

      expect(refusal).toContain(
        `The new worktree at ${target} was kept: It is no longer at the commit it was made at.`,
      )
      await expect(git(target, ['log', '-1', '--format=%s'])).resolves.toBe('meanwhile')
      await expect(git(repository, ['rev-parse', BRANCH])).resolves.toBe(
        await git(target, ['rev-parse', 'HEAD']),
      )
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
