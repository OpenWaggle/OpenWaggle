import type { ChildProcess } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startProcessHolding } from '../../services/git/__tests__/mutation-lock-other-process.test-support'
import {
  handOffIntoExistingWorkspace,
  SOURCE_WORKSPACE,
} from './session-workspace-handoff-existing.test-support'
import {
  createHandoffRepository,
  git,
  openWaggleRefs,
  REAL_GIT_TEST_TIMEOUT_MS,
  statusOf,
} from './workspace-handoff-git.test-support'

const seen = vi.hoisted(() => {
  const state: {
    rollbacks: number
    failAfterTheWrites: boolean
    beforeTheSourceIsReadAgain: () => Promise<void>
  } = { rollbacks: 0, failAfterTheWrites: false, beforeTheSourceIsReadAgain: async () => undefined }
  return state
})

// A handoff waits a second and a half for another process here, not fifteen minutes.
vi.mock('../../services/git/git-mutation-bounds', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../services/git/git-mutation-bounds')>()
  const HANDOFF_WAIT_MS = 1500
  return { ...real, GIT_HANDOFF_WAIT_LIMIT_MS: HANDOFF_WAIT_MS }
})

vi.mock('../git/workspace-handoff-restore', async (importOriginal) => {
  const real = await importOriginal<typeof import('../git/workspace-handoff-restore')>()
  const restoreWorkspaceHandoffSeed: typeof real.restoreWorkspaceHandoffSeed = (input) => {
    seen.rollbacks += 1
    return real.restoreWorkspaceHandoffSeed(input)
  }
  return { ...real, restoreWorkspaceHandoffSeed }
})

// The source is read again between the handoff's admission and its apply.
vi.mock('../git/workspace-handoff-snapshot', async (importOriginal) => {
  const real = await importOriginal<typeof import('../git/workspace-handoff-snapshot')>()
  const assertWorkspaceMatchesHandoffSeed: typeof real.assertWorkspaceMatchesHandoffSeed = async (
    input,
  ) => {
    await seen.beforeTheSourceIsReadAgain()
    return real.assertWorkspaceMatchesHandoffSeed(input)
  }
  return { ...real, assertWorkspaceMatchesHandoffSeed }
})

// The apply's last step, after everything is written, fails once when a test says so.
vi.mock('../git/workspace-handoff-apply-marker', async (importOriginal) => {
  const real = await importOriginal<typeof import('../git/workspace-handoff-apply-marker')>()
  const clearApplyMarker: typeof real.clearApplyMarker = (workingPath) => {
    if (!seen.failAfterTheWrites) return real.clearApplyMarker(workingPath)
    seen.failAfterTheWrites = false
    return Promise.reject(new Error('The apply was stopped after its writes.'))
  }
  return { ...real, clearApplyMarker }
})

/*
 * A handoff into an existing Workspace whose apply is refused. The service rolled the target
 * back after every refusal. For an apply that never started, because another OpenWaggle process
 * kept the repository, that waited a second time for the same lock, failed, and left the target
 * Workspace, which nothing had touched, marked failed with no way back. Real Git, real SQLite,
 * the real handoff service and another process that holds the repository's lock.
 */
describe('a handoff into an existing Workspace that is refused before it writes', () => {
  let temporaryRoot = ''
  let repository = ''
  let target = ''
  const children: ChildProcess[] = []

  beforeEach(async () => {
    const created = await createHandoffRepository()
    temporaryRoot = await fs.realpath(created.temporaryRoot)
    repository = path.join(temporaryRoot, path.basename(created.repository))
    target = path.join(temporaryRoot, 'existing')
    await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
    await fs.writeFile(path.join(repository, 'src', 'e.txt'), 'edited\n')
    Object.assign(seen, {
      rollbacks: 0,
      failAfterTheWrites: false,
      beforeTheSourceIsReadAgain: async () => undefined,
    })
  })

  afterEach(async () => {
    for (const child of children.splice(0)) child.kill('SIGKILL')
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  const handOff = () => handOffIntoExistingWorkspace({ temporaryRoot, repository, target })

  /** The target Workspace as the Host keeps one nothing happened to. */
  const UNTOUCHED = { lifecycle_state: 'ready', handoff_seed_state: 'none', handoff_seed_ref: null }

  it(
    'leaves the target ready when another OpenWaggle process kept the repository, and says so as a conflict',
    async () => {
      const other = await startProcessHolding(path.join(repository, '.git'))
      children.push(other.child)

      const { outcome, targetWorkspace, boundTo } = await handOff()

      expect(outcome).toMatchObject({
        effect: 'rejected',
        code: 'workspace_repository_busy',
        kind: 'conflict',
        message: expect.stringContaining(
          `Another OpenWaggle process (number ${String(other.pid)}) is changing the Git repository at ${path.join(repository, '.git')} and did not finish within 2 seconds.`,
        ),
      })
      expect(seen.rollbacks).toBe(0)
      expect(targetWorkspace).toEqual(UNTOUCHED)
      expect(boundTo).toBe(SOURCE_WORKSPACE)
      await expect(statusOf(target)).resolves.toBe('')
      await expect(openWaggleRefs(repository)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'does not roll back a target the apply refused before its first write',
    async () => {
      await fs.writeFile(path.join(target, 'src', 'e.txt'), 'theirs\n')

      const { outcome, targetWorkspace } = await handOff()

      expect(outcome).toMatchObject({
        effect: 'rejected',
        code: 'workspace_target_transfer_failed',
        message:
          'The target Workspace (the worktree of branch existing) has changes of its own. Commit or discard them there first.',
      })
      expect(seen.rollbacks).toBe(0)
      expect(targetWorkspace).toEqual(UNTOUCHED)
      await expect(statusOf(target)).resolves.toBe('M src/e.txt')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // QA round 20: "became dirty" is kept for a target that was clean when the handoff began.
  it(
    'says the target became dirty when its changes came after the handoff was admitted',
    async () => {
      seen.beforeTheSourceIsReadAgain = () =>
        fs.writeFile(path.join(target, 'src', 'e.txt'), 'theirs\n')

      const { outcome, targetWorkspace } = await handOff()

      expect(outcome).toMatchObject({
        effect: 'rejected',
        code: 'workspace_target_transfer_failed',
        message: 'Target Workspace became dirty before the handoff state was applied.',
      })
      expect(seen.rollbacks).toBe(0)
      expect(targetWorkspace).toEqual(UNTOUCHED)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'does not roll back a target when the source changed after the handoff was admitted',
    async () => {
      seen.beforeTheSourceIsReadAgain = () =>
        fs.writeFile(path.join(repository, 'src', 'e.txt'), 'edited again\n')

      const { outcome, targetWorkspace } = await handOff()

      expect(outcome).toMatchObject({
        effect: 'rejected',
        code: 'workspace_target_transfer_failed',
        message: 'Source Workspace changed after handoff admission.',
      })
      expect(seen.rollbacks).toBe(0)
      expect(targetWorkspace).toEqual(UNTOUCHED)
      await expect(statusOf(target)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'still rolls back a target the apply had written into',
    async () => {
      seen.failAfterTheWrites = true

      const { outcome, targetWorkspace } = await handOff()

      expect(outcome).toMatchObject({
        effect: 'rejected',
        code: 'workspace_target_transfer_failed',
        message: 'The apply was stopped after its writes.',
      })
      expect(seen.rollbacks).toBe(1)
      expect(targetWorkspace).toEqual(UNTOUCHED)
      await expect(statusOf(target)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
