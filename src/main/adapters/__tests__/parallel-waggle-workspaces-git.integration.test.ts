import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type HostEffectRunner, setHostEffectRunner } from '../../application/host-effect-runner'
import { ParallelWaggleWorkspaces } from '../../ports/parallel-waggle-workspaces'
import {
  createRepository,
  git,
  removeTemporaryFolders,
  temporaryFolder,
  TEST_TIMEOUT_MS,
} from '../git/__tests__/parallel-waggle-git.test-support'
import { GitParallelWaggleWorkspacesLive } from '../parallel-waggle-workspaces-git'

const removeHostUiWorktree = vi.hoisted(() => vi.fn())
// The module that removes a worktree also holds the worktree actions, which create one.
vi.mock('../../application/host-ui-worktree-operation', () => ({
  createHostUiWorktree: vi.fn(),
  removeHostUiWorktree,
}))

const runnerCalls = vi.hoisted(() => ({ count: 0 }))

function workspaces() {
  return Effect.runSync(
    Effect.flatMap(ParallelWaggleWorkspaces, Effect.succeed).pipe(
      Effect.provide(GitParallelWaggleWorkspacesLive),
    ),
  )
}

async function worktreeOf(repository: string, name: string) {
  const folder = path.join(await temporaryFolder(), name)
  await git(repository, ['worktree', 'add', '-b', name, folder])
  return folder
}

beforeEach(() => {
  removeHostUiWorktree.mockReset()
  runnerCalls.count = 0
  setHostEffectRunner(
    fromAny<HostEffectRunner, (effect: unknown) => Promise<Exit.Exit<unknown, unknown>>>(
      (effect: unknown) => {
        runnerCalls.count += 1
        return Effect.runPromiseExit(fromAny<Effect.Effect<unknown, unknown>, unknown>(effect))
      },
    ),
  )
})
afterEach(removeTemporaryFolders)

describe('the Parallel Waggle workspaces on Git', { timeout: TEST_TIMEOUT_MS }, () => {
  it('removes a clean worktree through the Settings operation without force', async () => {
    const repository = await createRepository()
    const worktree = await worktreeOf(repository, 'clean')
    removeHostUiWorktree.mockReturnValue(Effect.succeed({ ok: true }))
    const outcome = await Effect.runPromise(
      workspaces().removeWorktree({
        projectPath: repository,
        worktreePath: worktree,
        force: false,
      }),
    )
    expect(outcome).toEqual({ removed: true })
    expect(removeHostUiWorktree).toHaveBeenCalledWith(repository, { path: worktree })
  })

  it('forces the removal of a snapshotted worktree whose changes a snapshot holds', async () => {
    const repository = await createRepository()
    const worktree = await worktreeOf(repository, 'plain')
    await writeFile(path.join(worktree, 'seed.txt'), 'changed\n')
    removeHostUiWorktree.mockReturnValue(Effect.succeed({ ok: true }))
    const outcome = await Effect.runPromise(
      workspaces().removeWorktree({ projectPath: repository, worktreePath: worktree, force: true }),
    )
    expect(outcome).toEqual({ removed: true })
    expect(removeHostUiWorktree).toHaveBeenCalledWith(repository, { path: worktree, force: true })
  })

  it('keeps a worktree a snapshot cannot hold, without asking the Host to remove it', async () => {
    const repository = await createRepository()
    const worktree = await worktreeOf(repository, 'flagged')
    await git(worktree, ['update-index', '--skip-worktree', 'seed.txt'])
    await writeFile(path.join(worktree, 'seed.txt'), 'hidden edit\n')
    const outcome = await Effect.runPromise(
      workspaces().removeWorktree({ projectPath: repository, worktreePath: worktree, force: true }),
    )
    expect(outcome).toMatchObject({ removed: false, reason: expect.stringContaining('seed.txt') })
    expect(removeHostUiWorktree).not.toHaveBeenCalled()
    expect(runnerCalls.count).toBe(0)
  })

  it('reports what the Host refused, and lets a defect through', async () => {
    const repository = await createRepository()
    const worktree = await worktreeOf(repository, 'busy')
    removeHostUiWorktree.mockReturnValueOnce(
      Effect.succeed({ ok: false, code: 'worktree-in-use', message: 'This worktree is in use.' }),
    )
    const refused = await Effect.runPromise(
      workspaces().removeWorktree({
        projectPath: repository,
        worktreePath: worktree,
        force: false,
      }),
    )
    expect(refused).toEqual({ removed: false, reason: 'This worktree is in use.' })
    removeHostUiWorktree.mockReturnValueOnce(Effect.die(new Error('boom')))
    const exit = await Effect.runPromiseExit(
      workspaces().removeWorktree({
        projectPath: repository,
        worktreePath: worktree,
        force: false,
      }),
    )
    expect(Exit.isFailure(exit) && Exit.hasDies(exit)).toBe(true)
  })

  it('still reads an Attempt’s diff once the Session it was forked from is gone', async () => {
    const repository = await createRepository()
    // The source Session's worktree, with the turn the Attempt forks before (a Turn checkpoint).
    const source = await worktreeOf(repository, 'source')
    await writeFile(path.join(source, 'turn.txt'), 'turn\n')
    await git(source, ['add', '-A'])
    await git(source, ['commit', '-m', 'turn'])
    const checkpoint = (await git(source, ['rev-parse', 'HEAD'])).trim()
    await git(repository, [
      'update-ref',
      'refs/openwaggle/turn-checkpoints/source/turn-1',
      checkpoint,
    ])
    // The Attempt's own worktree starts from that commit, and works.
    const attempt = path.join(await temporaryFolder(), 'attempt')
    await git(repository, ['worktree', 'add', '-b', 'attempt', attempt, checkpoint])
    await writeFile(path.join(attempt, 'fix.txt'), 'fix\n')
    await git(attempt, ['add', '-A'])
    await git(attempt, ['commit', '-m', 'fix'])
    // Deleting the source Session removes its worktree, its branch and its checkpoints.
    await git(repository, ['worktree', 'remove', '--force', source])
    await git(repository, ['branch', '-D', 'source'])
    await git(repository, ['update-ref', '-d', 'refs/openwaggle/turn-checkpoints/source/turn-1'])
    await git(repository, ['reflog', 'expire', '--expire=now', '--all'])
    await git(repository, ['gc', '--prune=now', '--quiet'])
    const stats = await Effect.runPromise(
      workspaces().diffStats({ workingPath: attempt, baseCommit: checkpoint }),
    )
    expect(stats).toEqual({ additions: 1, deletions: 0, files: 1 })
  })

  it('answers null for a folder it cannot measure', async () => {
    const folder = await temporaryFolder()
    const base = await Effect.runPromise(workspaces().resolveBase(folder))
    expect(base).toBeNull()
  })
})
