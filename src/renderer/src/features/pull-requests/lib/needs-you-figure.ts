/** A count of what waits on the person, `capped` when it means "at least". */
export interface NeedsYouCount {
  readonly count: number
  readonly capped: boolean
}

export interface NeedsYouFigure extends NeedsYouCount {
  /** The number as drawn: "5", or "20+" when it means "at least". */
  readonly text: string
  /** What the number holds, for the tooltip and a screen reader: the two parts, split. */
  readonly label: string
}

function counted(count: NeedsYouCount) {
  return `${String(count.count)}${count.capped ? '+' : ''}`
}

function reviewsLabel(reviews: NeedsYouCount | null) {
  if (reviews === null || reviews.count === 0) return null
  const noun = reviews.count === 1 && !reviews.capped ? 'pull request needs' : 'pull requests need'
  return `${counted(reviews)} ${noun} your review`
}

function issuesLabel(issues: NeedsYouCount | null) {
  if (issues === null || issues.count === 0) return null
  const noun = issues.count === 1 && !issues.capped ? 'issue' : 'issues'
  return `${counted(issues)} ${noun} assigned to you`
}

/**
 * The Sidebar's number for Pull requests & Issues: everything that waits on the person, the
 * pull requests waiting for their review plus the open issues assigned to them. A part that is
 * unknown (null: not read yet, or no host connected) adds nothing. Null when nothing waits.
 */
export function needsYouFigure(reviews: NeedsYouCount | null, issues: NeedsYouCount | null) {
  const count = (reviews?.count ?? 0) + (issues?.count ?? 0)
  if (count === 0) return null
  const capped = reviews?.capped === true || issues?.capped === true
  const label = [reviewsLabel(reviews), issuesLabel(issues)].filter((part) => part !== null)
  const figure: NeedsYouFigure = {
    count,
    capped,
    text: counted({ count, capped }),
    label: label.join(' · '),
  }
  return figure
}
