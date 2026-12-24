import { useChangeRequestFigure } from '@/queries/change-request-page'

/**
 * The Sidebar row's figure (story 34): open requests waiting on the person's review on every
 * connected host, "20+" when the hosts only say "at least". Nothing while it is unknown, when
 * nothing waits, or when no host is connected. The words after the number are for a screen reader,
 * which reads the row's name from its content.
 */
export function PullRequestsFigure() {
  const { figure } = useChangeRequestFigure()
  if (figure === null || figure.hosts.length === 0 || figure.count === 0) return null
  const count = `${String(figure.count)}${figure.capped ? '+' : ''}`
  return (
    <span
      data-qa="sidebar-page-review-figure"
      className="ml-auto shrink-0 text-xs text-text-muted tabular-nums"
    >
      <span className="sr-only">, </span>
      {count}
      <span className="sr-only"> waiting on your review</span>
    </span>
  )
}
