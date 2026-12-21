import { cn } from '@/shared/lib/cn'

const DIFF_STAT_COMPACT_THRESHOLD = 1000
const DIFF_STAT_COMPACT_MILLION = 1_000_000
const DIFF_STAT_COMPACT_PRECISION = 10

/** Diff stat label mirroring the T3 Code reference: mono, tabular, +green/-red. */
export function hasNonZeroStat(stat: { additions: number; deletions: number }) {
  return stat.additions > 0 || stat.deletions > 0
}

function countLabel(count: number, singular: string, plural: string) {
  return `${count} ${count === 1 ? singular : plural}`
}

/** Spoken form of a diff stat, e.g. "1 addition, 3 deletions". */
export function describeDiffStat(stat: { additions: number; deletions: number }) {
  return `${countLabel(stat.additions, 'addition', 'additions')}, ${countLabel(stat.deletions, 'deletion', 'deletions')}`
}

function formatCompactDiffCount(value: number) {
  if (value < DIFF_STAT_COMPACT_THRESHOLD) return String(value)
  if (value < DIFF_STAT_COMPACT_MILLION) {
    const k = value / DIFF_STAT_COMPACT_THRESHOLD
    const rounded =
      k < DIFF_STAT_COMPACT_PRECISION ? k.toFixed(1).replace(/\.0$/, '') : Math.round(k)
    return `${rounded}k`
  }
  const m = value / DIFF_STAT_COMPACT_MILLION
  const rounded = m < DIFF_STAT_COMPACT_PRECISION ? m.toFixed(1).replace(/\.0$/, '') : Math.round(m)
  return `${rounded}m`
}

interface DiffStatLabelProps {
  readonly additions: number
  readonly deletions: number
  readonly className?: string
  /** `aligned` column-aligns counts across rows (tree rows); `inline` hugs the header count. */
  readonly layout?: 'aligned' | 'inline'
}

export function DiffStatLabel({
  additions,
  deletions,
  className,
  layout = 'aligned',
}: DiffStatLabelProps) {
  const hasLines = additions > 0 || deletions > 0
  return (
    <span
      className={cn(
        layout === 'inline'
          ? 'inline-flex items-center gap-1 tabular-nums align-middle'
          : 'inline-grid grid-cols-[4ch_4ch] gap-2 text-right tabular-nums align-middle',
        className,
      )}
    >
      <span className="sr-only">{describeDiffStat({ additions, deletions })}</span>
      {/* Both sides are shown whenever any line changed, by the rule of `shownDiffCounts`, written
          out here so the chat surface does not share `diff-counts.ts` with the lazy diff surfaces,
          which gave it a chunk of its own before a chat is ready. An empty cell keeps the counts
          of tree rows in their columns. */}
      <span aria-hidden="true" className="font-mono text-success">
        {hasLines ? `+${formatCompactDiffCount(additions)}` : null}
      </span>
      <span aria-hidden="true" className="font-mono text-error-text">
        {hasLines ? `-${formatCompactDiffCount(deletions)}` : null}
      </span>
    </span>
  )
}
