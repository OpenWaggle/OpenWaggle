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
    render(<PullRequestsFigure />)
    expect(figure()).toHaveTextContent(', 3 waiting on your review')
    expect(screen.getByText('3', { exact: false })).toHaveClass('tabular-nums')
  })

  it('says "20+" when the hosts only say at least that many', () => {
    read.figure = { count: 20, capped: true, hosts: [GITHUB] }
    render(<PullRequestsFigure />)
    expect(figure()).toHaveTextContent('20+')
  })

  it('shows nothing while unknown, when nothing waits, or when no host is connected', () => {
    const { rerender } = render(<PullRequestsFigure />)
    expect(figure()).toBeNull()

    read.figure = { count: 0, capped: false, hosts: [GITHUB] }
    rerender(<PullRequestsFigure />)
    expect(figure()).toBeNull()

    read.figure = { count: 0, capped: false, hosts: [] }
    rerender(<PullRequestsFigure />)
    expect(figure()).toBeNull()
  })
})
