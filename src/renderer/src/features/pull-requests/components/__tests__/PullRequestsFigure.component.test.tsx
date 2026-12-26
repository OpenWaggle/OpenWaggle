import type { ChangeRequestReviewFigure } from '@shared/types/change-request-page'
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PullRequestsFigure } from '../PullRequestsFigure'

const { read } = vi.hoisted(() => {
  const state: { figure: ChangeRequestReviewFigure | null } = { figure: null }
  return { read: state }
})
vi.mock('@/queries/change-request-page', () => ({
  useChangeRequestFigure: () => ({ figure: read.figure, error: null }),
}))

const GITHUB = {
  provider: 'github',
  host: 'github.com',
  outcome: { ok: true, value: { count: 3, capped: false } },
} as const

const figure = () => document.querySelector('[data-qa="sidebar-page-review-figure"]')

beforeEach(() => {
  read.figure = null
})

describe('the Pull requests row’s figure (story 34)', () => {
  it('shows the requests waiting on the person’s review, named for a screen reader', () => {
    read.figure = { count: 3, capped: false, hosts: [GITHUB] }
    render(<PullRequestsFigure glyph={false} />)
    expect(figure()).toHaveTextContent(', 3 waiting on your review')
    expect(screen.getByText('3', { exact: false })).toHaveClass('tabular-nums')
  })

  it('puts the Pull requests glyph before the number on the More row, in the figure’s colour', () => {
    read.figure = { count: 4, capped: false, hosts: [GITHUB] }
    const { rerender } = render(<PullRequestsFigure glyph={false} />)
    expect(document.querySelector('[data-qa="sidebar-page-review-glyph"]')).toBeNull()

    rerender(<PullRequestsFigure glyph id="more-row-review" />)
    const glyph = document.querySelector('[data-qa="sidebar-page-review-glyph"]')
    // lucide's GitPullRequest, drawn in currentColor at the text's size, before the number.
    expect(glyph).toHaveClass('lucide-git-pull-request', 'size-3')
    expect(glyph).toHaveAttribute('aria-hidden', 'true')
    expect(glyph?.nextSibling).toHaveTextContent(',')
    expect(figure()).toHaveClass('text-text-muted', 'text-xs', 'flex', 'items-center')
    expect(figure()).toHaveTextContent(', 4 waiting on your review')
    // The More row names itself and takes these words as its description, by this id.
    expect(figure()).toHaveAttribute('id', 'more-row-review')
  })

  it('says "20+" when the hosts only say at least that many', () => {
    read.figure = { count: 20, capped: true, hosts: [GITHUB] }
    render(<PullRequestsFigure glyph={false} />)
    expect(figure()).toHaveTextContent('20+')
  })

  it('shows nothing while unknown, when nothing waits, or when no host is connected', () => {
    const { rerender } = render(<PullRequestsFigure glyph={false} />)
    expect(figure()).toBeNull()

    read.figure = { count: 0, capped: false, hosts: [GITHUB] }
    rerender(<PullRequestsFigure glyph={false} />)
    expect(figure()).toBeNull()

    read.figure = { count: 0, capped: false, hosts: [] }
    rerender(<PullRequestsFigure glyph={false} />)
    expect(figure()).toBeNull()
  })
})
