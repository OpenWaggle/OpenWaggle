import { shownDiffCounts } from '@/shared/lib/diff-counts'

/**
 * A change's "+a -d" in green and red, showing both sides when any line changed and nothing for a
 * change without added or removed lines (`shownDiffCounts`).
 */
export function DiffCounts(props: {
  readonly additions: number
  readonly deletions: number
  readonly className?: string
  readonly additionsClassName?: string
  readonly deletionsClassName?: string
  readonly format?: (count: number) => string
}) {
  const shown = shownDiffCounts(props.additions, props.deletions, props.format)
  if (shown.additions === null && shown.deletions === null) return null
  return (
    <span className={props.className}>
      {shown.additions === null ? null : (
        <span className={props.additionsClassName ?? 'text-success'}>{shown.additions}</span>
      )}
      {shown.additions !== null && shown.deletions !== null ? ' ' : null}
      {shown.deletions === null ? null : (
        <span className={props.deletionsClassName ?? 'text-error'}>{shown.deletions}</span>
      )}
    </span>
  )
}
