import type { UsageCostBucket, UsageCostQuery } from '@shared/types/usage-cost'
import type { ReactNode } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { formatPercent } from '../lib/usage-cost-format'

/** The chart's layer colours, one per project up to the series limit (the theme's series palette). */
const SERIES_COLOR_CLASSES = [
  'bg-series-1',
  'bg-series-2',
  'bg-series-3',
  'bg-series-4',
  'bg-series-5',
  'bg-series-6',
] as const
/** "Other projects", and any project that is not its own layer. */
const OTHER_SERIES_COLOR_CLASS = 'bg-series-other'

export function seriesColorClass(colorIndex: number | undefined) {
  if (colorIndex === undefined) return OTHER_SERIES_COLOR_CLASS
  return SERIES_COLOR_CLASSES[colorIndex] ?? OTHER_SERIES_COLOR_CLASS
}

export function SeriesSwatch({ colorIndex }: { readonly colorIndex: number | undefined }) {
  return (
    <span
      aria-hidden="true"
      className={cn('inline-block size-2 shrink-0 rounded-full', seriesColorClass(colorIndex))}
    />
  )
}

/** A horizontal share bar, `fraction` of the way full. */
export function ShareBar({
  fraction,
  colorIndex,
}: {
  readonly fraction: number
  /** A chart layer's colour; undefined for "Other projects". */
  readonly colorIndex: number | undefined
}) {
  return (
    <span
      aria-hidden="true"
      className="block h-1.5 w-full overflow-hidden rounded-full bg-bg-tertiary"
    >
      <span
        className={cn('block h-full rounded-full', seriesColorClass(colorIndex))}
        style={{ width: formatPercent(fraction) }}
      />
    </span>
  )
}

export function originLabel(origin: UsageCostQuery['origin']) {
  if (origin === 'openwaggle') return 'OpenWaggle sessions'
  if (origin === 'other-pi-clients') return 'pi CLI & other clients'
  return 'all Pi sessions'
}

export function formatTierSummary(totals: UsageCostBucket) {
  const parts: string[] = []
  if (totals.recordedCostUsd > 0) parts.push('costs recorded in session history')
  if (totals.estimatedCostUsd > 0) parts.push('costs estimated from model rates')
  if (totals.unpricedTokens > 0) parts.push('unpriced tokens excluded from cost')
  return parts.length > 0 ? parts.join(', ') : 'no priced tokens yet'
}

/** A bordered panel holding a list or a table. */
export function Panel({
  children,
  className,
}: {
  readonly children: ReactNode
  readonly className?: string
}) {
  return (
    // A grey box on the main surface: in light its bars' tracks and hovered rows take the card's
    // step (ADR 0105) while the box keeps its own fill.
    <div
      data-surface="card"
      className={cn('overflow-hidden rounded-lg border border-border bg-bg-secondary', className)}
    >
      {children}
    </div>
  )
}

/** What a layout shows before its first answer, or when the answer failed. */
export function LayoutPlaceholder({
  errorMessage,
  onRetry,
}: {
  readonly errorMessage: string | null
  readonly onRetry: () => void
}) {
  if (errorMessage !== null) {
    return (
      <div
        data-surface="card"
        className="flex flex-col items-center rounded-lg border border-border bg-bg-secondary px-6 py-10 text-center"
      >
        <h2 className="text-sm font-semibold text-text-primary">Usage &amp; Cost is unavailable</h2>
        <p className="mt-2 max-w-sm text-sm text-text-tertiary">
          {errorMessage || 'The scan could not be read.'}
        </p>
        <Button variant="secondary" size="sm" className="mt-4" onClick={onRetry}>
          Try again
        </Button>
      </div>
    )
  }
  return (
    <output className="block rounded-lg border border-border bg-bg-secondary px-6 py-10 text-center text-sm text-text-tertiary">
      Scanning Pi sessions…
    </output>
  )
}

/** A layout's answer for an earlier range or origin stays on screen, dimmed, until the new one lands. */
export function UpdatingRegion({
  isUpdating,
  children,
}: {
  readonly isUpdating: boolean
  readonly children: ReactNode
}) {
  return (
    <div
      aria-busy={isUpdating}
      className={cn('flex flex-col gap-5 transition-opacity', isUpdating && 'opacity-60')}
    >
      {children}
    </div>
  )
}
