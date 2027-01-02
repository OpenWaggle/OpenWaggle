import { cn } from '@/shared/lib/cn'
import { SIDEBAR_PAGE_ICONS } from '@/shared/lib/sidebar-page-icons'
import { useChangeRequestFigure } from '@/queries/change-request-page'
import { useAssignedIssuesFigure } from '@/queries/issue-page'
import { type NeedsYouCount, needsYouFigure } from '../lib/needs-you-figure'

const PullRequestGlyph = SIDEBAR_PAGE_ICONS['pull-requests-issues']

/**
 * Intent-driven preload for the Pull requests & Issues page (issue #702): loads the lazy page
 * chunk and kicks off the Pull requests tab's list queries once the page chunk arrives.
 */
export function prefetchPullRequestsPage() {
  void import('./PullRequestsPage')
    .then((module) => module.prefetchPullRequestsLists())
    .catch(() => undefined)
}

export interface PullRequestsFigureProps {
  readonly glyph: boolean
  /** The figure's id, which the More row's `aria-describedby` names. */
  readonly id?: string
}

/**
 * The Sidebar row's figure (story 34): everything that waits on the person, the open requests
 * waiting on their review on every connected host plus the open issues assigned to them, "20+"
 * when a host only says "at least". Its tooltip splits it ("3 pull requests need your review · 2
 * issues assigned to you"). Nothing while it is unknown or nothing waits. The words after the
 * number are for a screen reader, which reads the row's name from its content; the More row, whose
 * name is its own, takes them as its description through `id`. With `glyph`, the page's glyph goes
 * before the number: the More row shows the figure beside its own count of pages, and two bare
 * numbers would read as one ("4 5").
 */
export function PullRequestsFigure({ glyph, id }: PullRequestsFigureProps) {
  const { figure } = useChangeRequestFigure()
  const issues = useAssignedIssuesFigure()
  const reviews: NeedsYouCount | null =
    figure === null || figure.hosts.length === 0
      ? null
      : { count: figure.count, capped: figure.capped }
  const total = needsYouFigure(reviews, issues)
  if (total === null) return null
  return (
    <span
      id={id}
      data-qa="sidebar-page-review-figure"
      title={total.label}
      className={cn(
        'ml-auto shrink-0 text-xs text-text-muted tabular-nums',
        glyph && 'flex items-center gap-0.5',
      )}
    >
      {glyph ? (
        <PullRequestGlyph
          aria-hidden="true"
          data-qa="sidebar-page-review-glyph"
          className="size-3"
        />
      ) : null}
      <span className="sr-only">, </span>
      {total.text}
      <span className="sr-only"> waiting on you: {total.label}</span>
    </span>
  )
}
