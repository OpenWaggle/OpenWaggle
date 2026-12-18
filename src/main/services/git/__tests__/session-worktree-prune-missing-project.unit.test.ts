import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionWorktreeRef } from '../worktree-cleanup'

const { removeGitWorktreeMock, validateGitWorktreeRemovalMock } = vi.hoisted(() => ({
  removeGitWorktreeMock: vi.fn(),
  validateGitWorktreeRemovalMock: vi.fn(),
}))

vi.mock('../../../adapters/git/worktree', () => ({
  removeGitWorktree: removeGitWorktreeMock,
  validateGitWorktreeRemoval: validateGitWorktreeRemovalMock,
}))

const { pruneSessionWorktree } = await import('../session-worktree-prune')

/*
 * #634: a managed worktree whose project folder no longer exists. Git cannot check it without its
 * repository, so it is never removed: its Workspace is forgotten and its folder named.
 */
describe('pruneSessionWorktree when the project folder no longer exists', () => {
  let root = ''
  let project = ''
  let worktree = ''

  beforeEach(async () => {
    removeGitWorktreeMock.mockReset()
    validateGitWorktreeRemovalMock.mockReset()
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-prune-gone-')))
    project = path.join(root, 'moved-away')
    worktree = path.join(root, 'worktree')
    await fs.mkdir(worktree)
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  function deps(refs: SessionWorktreeRef[], forgotten = true) {
    const order: string[] = []
    return {
      order,
      listWorktreeRefs: vi.fn(async () => refs),
      clearWorktree: vi.fn(async () => {}),
      forgetWorktree: vi.fn(async () => {
        order.push('forget')
        return forgotten
      }),
      recordKeptWorktree: vi.fn(async (kept: string | null) => {
        order.push(`record ${String(kept)}`)
      }),
    }
  }

  const prune = (d: ReturnType<typeof deps>, validateOnly = false) =>
    pruneSessionWorktree(
      {
        sessionId: 's1',
        projectPath: project,
        worktreePath: worktree,
        reason: 'delete',
        allowMissingWorkspaceReference: true,
        validateOnly,
      },
      d,
    )

  it('lets the deletion go on without asking Git', async () => {
    const d = deps([])

    await expect(prune(d, true)).resolves.toEqual({ status: 'ready-for-deletion' })
    expect(validateGitWorktreeRemovalMock).not.toHaveBeenCalled()
    expect(d.forgetWorktree).not.toHaveBeenCalled()
    expect(d.clearWorktree).not.toHaveBeenCalled()
  })

  it('forgets the Workspace, keeps the folder and names it', async () => {
    const d = deps([])

    await expect(prune(d)).resolves.toEqual({
      status: 'ready-for-deletion',
      keptWorktreePath: worktree,
    })
    expect(d.forgetWorktree).toHaveBeenCalledWith(project, worktree)
    // Journaled before the Workspace is forgotten, so a deletion that stops later still names it.
    expect(d.order).toEqual([`record ${worktree}`, 'forget'])
    expect(d.clearWorktree).toHaveBeenCalledWith('s1')
    expect(removeGitWorktreeMock).not.toHaveBeenCalled()
    await expect(fs.stat(worktree)).resolves.toBeDefined()
  })

  it('names nothing when the worktree folder went too, and journals none', async () => {
    await fs.rm(worktree, { recursive: true })
    const d = deps([])

    await expect(prune(d)).resolves.toEqual({ status: 'ready-for-deletion' })
    expect(d.order).toEqual([`record ${worktree}`, 'forget', 'record null'])
  })

  // Something is there, though it cannot be read through: the person is told where it is.
  it('names a worktree that is a link to nothing', async () => {
    await fs.rm(worktree, { recursive: true })
    await fs.symlink(path.join(root, 'nowhere'), worktree)

    await expect(prune(deps([]))).resolves.toEqual({
      status: 'ready-for-deletion',
      keptWorktreePath: worktree,
    })
  })

  it('keeps the deletion pending when the Host refuses to forget the Workspace', async () => {
    const d = deps([], false)

    await expect(prune(d)).resolves.toEqual({
      status: 'retained',
      reason: 'worktree-removal-refused',
    })
    expect(d.clearWorktree).not.toHaveBeenCalled()
  })

  it('leaves a worktree another Session still works in alone', async () => {
    const d = deps([{ sessionId: 's2', worktreePath: worktree }])

    await expect(prune(d)).resolves.toEqual({ status: 'ready-for-deletion' })
    expect(d.forgetWorktree).not.toHaveBeenCalled()
  })
})
