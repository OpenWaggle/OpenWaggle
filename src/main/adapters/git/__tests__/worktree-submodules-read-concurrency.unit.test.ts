import { beforeEach, describe, expect, it, vi } from 'vitest'
import { submoduleRemovalRefusal } from '../worktree-submodules'

const READ_LIMIT = 4

const reads = vi.hoisted(() => {
  const state = {
    worktree: '/worktrees/wt',
    perLevel: 4,
    levels: 3,
    inFlight: 0,
    most: 0,
    inspected: new Array<string>(),
    /** A read that takes a moment, counted while it runs. */
    async counted<T>(value: T) {
      state.inFlight += 1
      state.most = Math.max(state.most, state.inFlight)
      await new Promise((resolve) => setTimeout(resolve, 2))
      state.inFlight -= 1
      return value
    },
  }
  return state
})
const { worktree: WORKTREE, perLevel: PER_LEVEL, levels: LEVELS } = reads

const names = vi.hoisted(() =>
  Array.from({ length: reads.perLevel }, (_, index) => `s${String(index)}`),
)

vi.mock('../worktree-submodule-checks', async (importOriginal) => {
  const original = await importOriginal<typeof import('../worktree-submodule-checks')>()
  const { default: path } = await import('node:path')
  // Every checkout holds `perLevel` submodules, down to `levels` levels below the worktree.
  const depthOf = (folder: string) =>
    path.relative(reads.worktree, folder).split(path.sep).filter(Boolean).length
  return {
    ...original,
    readSubmoduleIndex: (folder: string) =>
      reads.counted({
        submodulePaths: depthOf(folder) < reads.levels ? names : [],
        marked: 'none' as const,
        trackedFolders: [],
      }),
  }
})

// No ignored folders: the listing streams nothing.
vi.mock('../stream-git', async (importOriginal) => {
  const original = await importOriginal<typeof import('../stream-git')>()
  return { ...original, streamGit: () => Promise.resolve({ code: 0, stdout: '', stderr: '' }) }
})

// No worktree of the project is listed, so none is inside this one.
vi.mock('../run-git', async (importOriginal) => {
  const original = await importOriginal<typeof import('../run-git')>()
  return { ...original, runGit: () => Promise.resolve({ code: 0, stdout: '', stderr: '' }) }
})

vi.mock('../workspace-handoff-submodule-state', async (importOriginal) => {
  const original = await importOriginal<typeof import('../workspace-handoff-submodule-state')>()
  return {
    ...original,
    checkoutRoot: () => Promise.resolve(reads.worktree),
    checkoutGitDir: () => Promise.resolve('/repository/.git/worktrees/wt'),
    repositoriesNotCheckedOut: () => Promise.resolve([]),
    // No commits of their own: only the walk's reads are counted.
    submoduleGit: () => Promise.resolve({ code: 0, stdout: '', stderr: '' }),
    inspectSubmoduleCheckout: (folder: string) => {
      reads.inspected.push(folder)
      // Kept elsewhere, so no repository of its own is read.
      return reads.counted({
        gitDir: `/elsewhere${folder}`,
        head: null,
        headRef: null,
        dirty: false,
      })
    },
  }
})

beforeEach(() => {
  reads.inFlight = 0
  reads.most = 0
  reads.inspected = new Array<string>()
})

/*
 * Review round 4 of #610 (B-P3). Each checkout read its submodules four at a time, and each of
 * those read its own four at a time, so the limit grew with every level: 4, 16, 64. The walk now
 * reads one level at a time under the one limit.
 */
describe('reading the submodules of a worktree, at every depth', () => {
  it('reads at most four at once, however deep they are nested', async () => {
    await expect(submoduleRemovalRefusal(WORKTREE)).resolves.toBeNull()

    expect(reads.inspected).toHaveLength(PER_LEVEL + PER_LEVEL ** 2 + PER_LEVEL ** LEVELS)
    expect(reads.most).toBe(READ_LIMIT)
  })
})
