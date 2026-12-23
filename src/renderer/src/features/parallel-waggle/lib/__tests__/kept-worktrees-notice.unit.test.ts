import { describe, expect, it } from 'vitest'
import { keptWorktreesNotice } from '../kept-worktrees-notice'

describe('keptWorktreesNotice', () => {
  it('says nothing when every worktree was removed', () => {
    expect(keptWorktreesNotice({ kept: 0, keptReasons: [] })).toBeNull()
  })

  it('names the reason of one kept worktree', () => {
    expect(keptWorktreesNotice({ kept: 1, keptReasons: ['A submodule has edits.'] })).toBe(
      '1 worktree was kept on disk. A submodule has edits.',
    )
  })

  it('counts several and lists each distinct reason once', () => {
    expect(
      keptWorktreesNotice({ kept: 3, keptReasons: ['It is in use.', 'It is in use.', 'Other.'] }),
    ).toBe('3 worktrees were kept on disk. It is in use. Other.')
  })

  it('counts the worktrees even when no reason came with them', () => {
    expect(keptWorktreesNotice({ kept: 2, keptReasons: [] })).toBe('2 worktrees were kept on disk.')
  })
})
