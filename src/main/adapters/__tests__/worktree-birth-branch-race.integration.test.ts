import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { BoundWorkspaceResource } from '../../store/session-details'
import { createWorktreeFor } from '../pi/agent-kernel/session-worktree-birth-support'
import { asWorktreeMutation } from '../git/worktree-git'
import { removeNewWorktree } from '../git/worktree-lfs-bytes'
import {
  createHandoffRepository,
  git,
  REAL_GIT_TEST_TIMEOUT_MS,
} from './workspace-handoff-git.test-support'

const BRANCH = 'ow/session-raced'

/** Long enough for everything the birth does before it waits for the lock. */
const BEFORE_THE_LOCK_MS = 1_000

/*
 * Review round 3 of #610 (B-P3a). A birth with a handoff waiting read whether its branch was
 * there before `createGitWorktree` waited for the mutation lock. A branch made in that gap was
 * taken for the birth's own, the add checked it out, and a refused handoff then deleted it. The
 * add now tells the birth, under the lock, whether it made the branch.
 */
describe('a worktree birth whose branch appears while it waits for the lock', () => {
  let temporaryRoot = ''
  let repository = ''

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  it(
    'does not take the branch for its own, and a refused handoff keeps it',
    async () => {
      const head = await git(repository, ['rev-parse', 'HEAD'])
      const workingPath = path.join(temporaryRoot, 'born')
      const workspace = {
        id: 'workspace-raced',
        projectPath: repository,
        kind: 'managed-worktree',
        workingPath,
        lifecycleState: 'pending',
        worktreeBranch: BRANCH,
        worktreeBaseRef: head,
        worktreeStartFromOrigin: false,
        handoffSeedRef: 'refs/openwaggle/workspace-handoffs/workspace-raced',
        handoffSeedBaseRef: head,
        handoffSeedState: 'pending',
      } satisfies BoundWorkspaceResource

      // Another mutation holds the repository while the birth starts; the branch is made then.
      const { promise: released, resolve: release } = Promise.withResolvers<void>()
      const { promise: held, resolve: hold } = Promise.withResolvers<void>()
      const holding = asWorktreeMutation([repository], async () => {
        hold()
        await released
        return { ok: true, message: 'held', path: repository }
      })
      await held
      const birth = createWorktreeFor(workspace, repository, {
        path: workingPath,
        branch: BRANCH,
        baseRef: head,
      })
      await new Promise((resolve) => setTimeout(resolve, BEFORE_THE_LOCK_MS))
      await git(repository, ['branch', BRANCH, head])
      release()
      await holding

      const born = await birth
      expect(born.result).toMatchObject({ ok: true })
      expect(born.createdBranch).toBe(false)

      // As a refused handoff removes the worktree it was applied to.
      await expect(
        removeNewWorktree({
          projectPath: repository,
          worktreePath: workingPath,
          branch: BRANCH,
          createdBranch: born.createdBranch,
        }),
      ).resolves.toBeNull()
      await expect(git(repository, ['rev-parse', `refs/heads/${BRANCH}`])).resolves.toBe(head)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
