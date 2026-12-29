import { useChangeRequestFigure } from '@/queries/change-request-page'
import { cn } from '@/shared/lib/cn'
import { SIDEBAR_PAGE_ICONS } from '@/shared/lib/sidebar-page-icons'

const PullRequestGlyph = SIDEBAR_PAGE_ICONS['pull-requests']

/**
 * Intent-driven preload for the Pull requests page (issue #702): loads the lazy page chunk and
 * kicks off the active tab's list queries once the page chunk arrives.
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
 * The Sidebar row's figure (story 34): open requests waiting on the person's review on every
 * connected host, "20+" when the hosts only say "at least". Nothing while it is unknown, when
 * nothing waits, or when no host is connected. The words after the number are for a screen reader,
 * which reads the row's name from its content; the More row, whose name is its own, takes them as
 * its description through `id`. With `glyph`, the Pull requests row's glyph goes before the
 * number: the More row shows the figure beside its own count of pages, and two bare numbers would
 * read as one ("4 5").
 */
export function PullRequestsFigure({ glyph, id }: PullRequestsFigureProps) {
  const { figure } = useChangeRequestFigure()
  if (figure === null || figure.hosts.length === 0 || figure.count === 0) return null
  const count = `${String(figure.count)}${figure.capped ? '+' : ''}`
  return (
    <span
      id={id}
      data-qa="sidebar-page-review-figure"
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
      {count}
      <span className="sr-only"> waiting on your review</span>
    </span>
  )
}
