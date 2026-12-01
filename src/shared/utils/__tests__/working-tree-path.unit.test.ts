import { describe, expect, it } from 'vitest'
import { isSameWorkingTree } from '../working-tree-path'

describe('isSameWorkingTree', () => {
  it.each([
    { a: '/repo', b: '/repo', same: true },
    { a: '/repo/', b: '/repo', same: true },
    { a: '/repo/src', b: '/repo', same: true },
    { a: '/repo', b: '/repo/src', same: true },
    { a: 'C:\\repo\\src', b: 'C:/repo', same: true },
    { a: 'C:\\repo\\', b: 'C:\\repo', same: true },
    // A same-prefix sibling is another tree.
    { a: '/repo-2', b: '/repo', same: false },
    { a: '/repo2', b: '/repo', same: false },
    // A Session worktree lives outside the checkout.
    { a: '/wt/repo/session-1', b: '/repo', same: false },
  ])('$a and $b are the same tree: $same', ({ a, b, same }) => {
    expect(isSameWorkingTree(a, b)).toBe(same)
  })
})
