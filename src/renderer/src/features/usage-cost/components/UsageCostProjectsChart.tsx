import { type KeyboardEvent, useRef, useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import {
  formatMetric,
  type UsageCostChartBar,
  type UsageCostChartSeries,
} from '../lib/usage-cost-projects'
import type { UsageCostMetric } from '../state/usage-cost-preferences-store'
import { SeriesSwatch, seriesColorClass } from './usage-cost-parts'

interface UsageCostProjectsChartProps {
  readonly bars: readonly UsageCostChartBar[]
  readonly series: readonly UsageCostChartSeries[]
  readonly metric: UsageCostMetric
  readonly pinnedKey: string | null
  readonly tall: boolean
  readonly onTogglePin: (key: string) => void
}

const PERCENT = 100
/** Room above the tallest bar, so it never touches the top grid line's label. */
const AXIS_HEADROOM = 1.08
const AXIS_FRACTIONS = [1, 0.5, 0] as const
/** About this many dates under the chart, however many bars it has. */
const MAX_AXIS_LABELS = 6
const HALF = 2

function barTotal(series: readonly UsageCostChartSeries[], index: number) {
  return series.reduce((sum, layer) => sum + (layer.values[index] ?? 0), 0)
}

/**
 * A bar per day (or per week on a long range), stacked by project. Pointing at a bar or focusing
 * it shows its breakdown; pressing it pins it. The bars are one tab stop, moved with the arrows.
 */
export function UsageCostProjectsChart({
  bars,
  series,
  metric,
  pinnedKey,
  tall,
  onTogglePin,
}: UsageCostProjectsChartProps) {
  const [shownIndex, setShownIndex] = useState<number | null>(null)
  const barRefs = useRef<(HTMLButtonElement | null)[]>([])
  const totals = bars.map((_, index) => barTotal(series, index))
  const axisMax = Math.max(0, ...totals) * AXIS_HEADROOM
  const pinnedIndex = bars.findIndex((bar) => bar.key === pinnedKey)
  const tabStop = pinnedIndex === -1 ? bars.length - 1 : pinnedIndex
  const labelStep = Math.max(1, Math.ceil(bars.length / MAX_AXIS_LABELS))
  const measure = metric === 'cost' ? 'spend' : 'tokens'

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next =
      event.key === 'ArrowRight' ? index + 1 : event.key === 'ArrowLeft' ? index - 1 : null
    if (next === null || next < 0 || next >= bars.length) return
    event.preventDefault()
    barRefs.current[next]?.focus()
  }

  return (
    <div className="flex gap-2">
      <div aria-hidden="true" className={cn('relative w-12 shrink-0', tall ? 'h-105' : 'h-60')}>
        {AXIS_FRACTIONS.map((fraction) => (
          <span
            key={fraction}
            className="absolute right-0 translate-y-1/2 text-xs text-text-tertiary tabular-nums"
            style={{ bottom: `${fraction * PERCENT}%` }}
          >
            {formatMetric(axisMax * fraction, metric)}
          </span>
        ))}
      </div>
      <div className="relative min-w-0 flex-1">
        {AXIS_FRACTIONS.map((fraction) => (
          <span
            key={fraction}
            aria-hidden="true"
            className="absolute inset-x-0 border-t border-border"
            style={{ bottom: `${fraction * PERCENT}%` }}
          />
        ))}
        <div
          role="group"
          aria-label={`Daily ${measure} by project`}
          className={cn('relative flex items-end gap-px', tall ? 'h-105' : 'h-60')}
        >
          {bars.map((bar, index) => {
            const total = totals[index] ?? 0
            const dimmed = pinnedIndex !== -1 && pinnedIndex !== index
            return (
              <Button
                key={bar.key}
                ref={(element) => {
                  barRefs.current[index] = element
                }}
                variant="unstyled"
                size="none"
                aria-label={`${bar.label}, ${formatMetric(total, metric)}`}
                aria-pressed={index === pinnedIndex}
                tabIndex={index === tabStop ? 0 : -1}
                onClick={() => onTogglePin(bar.key)}
                onKeyDown={(event) => onKeyDown(event, index)}
                onPointerEnter={() => setShownIndex(index)}
                onPointerLeave={() => setShownIndex(null)}
                onFocus={() => setShownIndex(index)}
                onBlur={() => setShownIndex(null)}
                className={cn(
                  'flex h-full min-w-px flex-1 cursor-pointer flex-col-reverse rounded-sm hover:bg-bg-hover',
                  index === pinnedIndex && 'bg-bg-hover',
                )}
              >
                <span
                  className={cn(
                    'flex w-full flex-col-reverse overflow-hidden rounded-sm',
                    dimmed && 'opacity-30',
                  )}
                  style={{ height: axisMax === 0 ? 0 : `${(total / axisMax) * PERCENT}%` }}
                >
                  {series.map((layer) => {
                    const value = layer.values[index] ?? 0
                    return value > 0 ? (
                      <span
                        key={layer.key}
                        className={cn('w-full', seriesColorClass(layer.colorIndex))}
                        style={{ flexGrow: value }}
                      />
                    ) : null
                  })}
                </span>
              </Button>
            )
          })}
        </div>
        {shownIndex === null ? null : (
          <ChartTooltip bars={bars} series={series} metric={metric} index={shownIndex} />
        )}
        <div aria-hidden="true" className="mt-1 flex gap-px">
          {bars.map((bar, index) => (
            <span
              key={bar.key}
              className="min-w-px flex-1 text-xs whitespace-nowrap text-text-tertiary"
            >
              {index % labelStep === 0 ? bar.label : ''}
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}

/** The pointed-at bar's breakdown, largest layer first. */
function ChartTooltip({
  bars,
  series,
  metric,
  index,
}: {
  readonly bars: readonly UsageCostChartBar[]
  readonly series: readonly UsageCostChartSeries[]
  readonly metric: UsageCostMetric
  readonly index: number
}) {
  const bar = bars[index]
  if (bar === undefined) return null
  const layers = series
    .map((layer) => ({ layer, value: layer.values[index] ?? 0 }))
    .filter((entry) => entry.value > 0)
    .sort((a, b) => b.value - a.value)
  const onLeft = index < bars.length / HALF
  const edge = `${((onLeft ? index + 1 : bars.length - index) / bars.length) * PERCENT}%`

  return (
    <div
      role="tooltip"
      className="pointer-events-none absolute top-2 z-10 flex min-w-44 flex-col gap-0.5 rounded-md border border-border-light bg-bg-tertiary px-2.5 py-2 text-xs shadow-lg"
      style={onLeft ? { left: edge } : { right: edge }}
    >
      <div className="flex justify-between gap-3 font-medium text-text-primary">
        <span>{bar.label}</span>
        <span className="tabular-nums">{formatMetric(barTotal(series, index), metric)}</span>
      </div>
      {layers.length === 0 ? <span className="text-text-tertiary">No usage</span> : null}
      {layers.map(({ layer, value }) => (
        <div key={layer.key} className="flex justify-between gap-3 text-text-secondary">
          <span className="flex min-w-0 items-center gap-1.5">
            <SeriesSwatch colorIndex={layer.colorIndex} />
            <span className="truncate">{layer.label}</span>
          </span>
          <span className="tabular-nums">{formatMetric(value, metric)}</span>
        </div>
      ))}
    </div>
  )
}
