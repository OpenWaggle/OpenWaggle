import { describe, expect, it, vi } from 'vitest'
import { createCheckoutProgressTracker, parseGitCheckoutProgress } from '../worktree-add'

describe('worktree checkout progress parsing', () => {
  it('parses Updating files and Filtering content percentages and clamps bounds', () => {
    expect(parseGitCheckoutProgress('Updating files:  42% (123/292)\r')).toBe(42)
    expect(parseGitCheckoutProgress('Updating files: 10% (1/10)\rUpdating files: 87% (9/10)')).toBe(
      87,
    )
    expect(parseGitCheckoutProgress('Filtering content: 100% (5/5), done.\n')).toBe(100)
    expect(parseGitCheckoutProgress('Preparing worktree (new branch feat/demo)\n')).toBeNull()
  })

  it('tracks progress monotonically across chunk boundaries without duplicate emissions', () => {
    const reported: number[] = []
    const onProgress = vi.fn((pct: number) => reported.push(pct))
    const tracker = createCheckoutProgressTracker(onProgress)

    tracker.feed('Updating fil')
    tracker.feed('es:  15% (15/100)\r')
    tracker.feed('Updating files:  15% (15/100)\r')
    tracker.feed('Updating files:  10% (10/100)\r')
    tracker.feed('Updating files:  64% (64/100)\r')
    tracker.feed('Updating files: 100% (100/100), done.\n')

    expect(reported).toEqual([15, 64, 100])
  })
})
