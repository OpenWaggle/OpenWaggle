import type { GitStatusSummary } from '@shared/types/git'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { shownDiffCounts } from '@/shared/lib/diff-counts'
import { DiffToggleButton } from '../HeaderDiffToggleButton'

function status(additions: number, deletions: number) {
  return {
    branch: 'main',
    additions,
    deletions,
    filesChanged: 1,
    changedFiles: [],
    clean: false,
    ahead: 0,
    behind: 0,
  } satisfies GitStatusSummary
}

/*
 * The top bar writes the count rule out instead of importing `diff-counts.ts`: shared by the first
 * load and the lazy diff surfaces, the module was a chunk of its own, one more request before a
 * chat is ready (#610 after #611). Its copy must say what `shownDiffCounts` says.
 */
describe('the top bar Changes counts', () => {
  it.each([
    [0, 0],
    [1, 0],
    [0, 2],
    [3, 4],
    [1500, 20],
  ])('show %i and %i as shownDiffCounts does', (additions, deletions) => {
    render(
      <DiffToggleButton
        error={null}
        isChatRoute
        isLoading={false}
        open={false}
        projectPath="/repo"
        status={status(additions, deletions)}
        onToggle={vi.fn()}
      />,
    )

    const shown = shownDiffCounts(additions, deletions)
    const sides = [shown.additions, shown.deletions].filter((side) => side !== null)
    const button = screen.getByRole('button', { name: 'Changes' })
    expect(button.textContent).toBe(sides.length === 0 ? 'Changes' : sides.join(''))
    expect(button).toHaveAttribute(
      'title',
      sides.length === 0 ? 'Changes' : `Changes: ${sides.join(' ')}`,
    )
  })
})
