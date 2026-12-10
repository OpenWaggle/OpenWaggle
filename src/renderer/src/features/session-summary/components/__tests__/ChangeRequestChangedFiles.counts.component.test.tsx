import type { VcsChangeRequestDetails } from '@shared/types/git'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ChangeRequestChangedFiles } from '../ChangeRequestPanelDetails'

const DETAILS = {
  title: 'Ship lifecycle panel',
  url: 'https://github.com/o/r/pull/7',
  baseRef: 'main',
  headRef: 'feature/panel',
  state: 'open',
  reference: '7',
  headCommit: 'abcdef1234567890',
  author: 'octocat',
  changedFiles: 3,
  additions: 4,
  deletions: 1,
  files: [
    { path: 'src/panel.tsx', additions: 4, deletions: 1 },
    { path: 'assets/logo.png', additions: 0, deletions: 0 },
    { path: 'scripts/run.sh', additions: 0, deletions: 0 },
  ],
  checks: [],
  reviewDecision: 'approved',
  mergeability: 'mergeable',
  commentsCount: 0,
  reviewsCount: 0,
  reviewThreadsCount: null,
  unresolvedReviewThreadsCount: null,
  merge: { allowed: true, reason: null, methods: ['merge'] },
} satisfies VcsChangeRequestDetails

describe('the change request’s changed files', () => {
  /*
   * A binary file, a mode-only change or a pure rename added and removed no line, and its row read
   * "+0 -0", where the Changes panel's navigator and the commit dialog show no counts for it.
   */
  it('lists a file without added or removed lines without counts, and counts the rest', () => {
    render(
      <ChangeRequestChangedFiles
        details={DETAILS}
        currentRef="feature/panel"
        onOpenDiff={vi.fn()}
      />,
    )

    expect(screen.getAllByRole('listitem').map((row) => row.textContent)).toEqual([
      'src/panel.tsx+4-1',
      'assets/logo.png',
      'scripts/run.sh',
    ])
  })
})
