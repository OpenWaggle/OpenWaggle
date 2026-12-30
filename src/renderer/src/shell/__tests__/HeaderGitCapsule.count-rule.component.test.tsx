import type { GitStatusSummary } from '@shared/types/git'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { shownDiffCounts } from '@/shared/lib/diff-counts'
import { HeaderGitCapsule } from '../HeaderGitCapsule'

function status(additions: number, deletions: number, overrides?: Partial<GitStatusSummary>) {
  return {
    branch: 'main',
    additions,
    deletions,
    filesChanged: 1,
    changedFiles: [],
    clean: false,
    ahead: 0,
    behind: 0,
    ...overrides,
  } satisfies GitStatusSummary
}

/*
 * The top bar writes the count rule out instead of importing `diff-counts.ts`: shared by the first
 * load and the lazy diff surfaces, the module was a chunk of its own, one more request before a
 * chat is ready (#610 after #611). Its copy must say what `shownDiffCounts` says when lines
 * changed, and hide the Changes/Commit controls altogether on a clean tree.
 */
describe('the top bar Git capsule counts', () => {
  it.each([
    [1, 0, '+1-0', 'Changes: +1 -0'],
    [0, 2, '+0-2', 'Changes: +0 -2'],
    [3, 4, '+3-4', 'Changes: +3 -4'],
    [1500, 20, '+1500-20', 'Changes: +1500 -20'],
  ])('shows %i and %i as shownDiffCounts does', (additions, deletions, text, title) => {
    render(
      <HeaderGitCapsule
        diffOpen={false}
        isChatRoute
        isCommitting={false}
        status={status(additions, deletions)}
        onToggleDiff={vi.fn()}
        onOpenCommit={vi.fn()}
      />,
    )

    const shown = shownDiffCounts(additions, deletions)
    const sides = [shown.additions, shown.deletions].filter((side) => side !== null)
    const button = screen.getByRole('button', { name: 'Changes' })
    expect(button.textContent).toBe(text)
    expect(button.textContent).toBe(sides.join(''))
    expect(button).toHaveAttribute('title', title)
  })

  it('shows file count without +0 -0 for dirty non-line changes (binary, mode, rename)', () => {
    render(
      <HeaderGitCapsule
        diffOpen={false}
        isChatRoute
        isCommitting={false}
        status={status(0, 0, { filesChanged: 1, clean: false })}
        onToggleDiff={vi.fn()}
        onOpenCommit={vi.fn()}
      />,
    )

    const shown = shownDiffCounts(0, 0)
    expect(shown).toEqual({ additions: null, deletions: null })
    const button = screen.getByRole('button', { name: 'Changes' })
    expect(button.textContent).toBe('1 file')
    expect(button).not.toHaveTextContent('+0')
    expect(button).not.toHaveTextContent('-0')
    expect(button).toHaveAttribute('title', 'Changes: 1 file')
    expect(screen.getByRole('button', { name: 'Open commit dialog' })).toBeInTheDocument()
  })

  it('hides Changes and Commit on a clean working tree while keeping the informational branch', () => {
    render(
      <HeaderGitCapsule
        diffOpen={false}
        isChatRoute
        isCommitting={false}
        status={status(0, 0, { branch: 'feat/header', filesChanged: 0, clean: true })}
        onToggleDiff={vi.fn()}
        onOpenCommit={vi.fn()}
      />,
    )

    const branch = document.querySelector('[data-qa="header-session-branch"]')
    expect(branch).toHaveTextContent('feat/header')
    expect(branch?.tagName).toBe('SPAN')
    expect(screen.queryByRole('button', { name: 'Changes' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Open commit dialog' })).toBeNull()
  })

  it('shows combined branchChanges counts when the working tree is clean on a feature branch', () => {
    render(
      <HeaderGitCapsule
        diffOpen={false}
        isChatRoute
        isCommitting={false}
        status={status(0, 0, {
          branch: 'feat/pr-branch',
          filesChanged: 0,
          clean: true,
          branchChanges: { filesChanged: 4, additions: 120, deletions: 35 },
        })}
        onToggleDiff={vi.fn()}
        onOpenCommit={vi.fn()}
      />,
    )

    const button = screen.getByRole('button', { name: 'Changes' })
    expect(button.textContent).toBe('+120-35')
    expect(button).toHaveAttribute('title', 'Changes: +120 -35')
    expect(screen.queryByRole('button', { name: 'Open commit dialog' })).toBeNull()
  })

  it('prefers Hive rollupCounts when provided so Header matches the All diff scope', () => {
    render(
      <HeaderGitCapsule
        diffOpen={false}
        isChatRoute
        isCommitting={false}
        status={status(1, 1, {
          branch: 'feat/queen',
          filesChanged: 1,
          clean: false,
          branchChanges: { filesChanged: 2, additions: 10, deletions: 2 },
        })}
        rollupCounts={{ filesChanged: 7, additions: 250, deletions: 40 }}
        onToggleDiff={vi.fn()}
        onOpenCommit={vi.fn()}
      />,
    )

    const button = screen.getByRole('button', { name: 'Changes' })
    expect(button.textContent).toBe('+250-40')
    expect(button).toHaveAttribute('title', 'Changes: +250 -40')
  })
})
