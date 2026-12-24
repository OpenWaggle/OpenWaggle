import type { UsageCostBucket, UsageCostLayoutProject } from '@shared/types/usage-cost'
import { GitBranch } from 'lucide-react'
import { useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { Checkbox } from '@/shared/ui/Checkbox'
import { formatTokenCount, formatUsd, totalCostUsd } from '../lib/usage-cost-format'
import { formatMetric, metricValue, projectKey } from '../lib/usage-cost-projects'
import type { UsageCostMetric } from '../state/usage-cost-preferences-store'
import { Panel, SeriesSwatch, ShareBar } from './usage-cost-parts'

/** Rows shown before "Show more"; a long history has a hundred projects or more. */
const LIST_PAGE_SIZE = 20

interface UsageCostProjectListProps {
  readonly rows: readonly {
    readonly project: UsageCostLayoutProject
    readonly bucket: UsageCostBucket
  }[]
  readonly metric: UsageCostMetric
  readonly ticked: readonly string[]
  /** Each chart layer's colour, by project key. */
  readonly colorByKey: ReadonlyMap<string, number>
  /** The pinned bar's rows leave out sessions and worktrees, which count the whole range. */
  readonly pinned: boolean
  readonly onToggle: (key: string) => void
}

/** The projects, largest first, each with a tick that narrows the page to the ticked ones. */
export function UsageCostProjectList({
  rows,
  metric,
  ticked,
  colorByKey,
  pinned,
  onToggle,
}: UsageCostProjectListProps) {
  const [expanded, setExpanded] = useState(false)
  if (rows.length === 0) {
    return (
      <Panel className="px-4 py-5 text-center text-xs text-text-tertiary">
        No usage on this day.
      </Panel>
    )
  }
  const shown = expanded ? rows : rows.slice(0, LIST_PAGE_SIZE)
  const max = Math.max(...rows.map((row) => metricValue(row.bucket, metric)))
  const tickedKeys = new Set(ticked)

  return (
    <Panel>
      <ul className="divide-y divide-border">
        {shown.map(({ project, bucket }) => {
          const key = projectKey(project.projectPath)
          const isTicked = tickedKeys.has(key)
          const value = metricValue(bucket, metric)
          return (
            <li key={key}>
              <label
                className={cn(
                  'flex cursor-pointer items-center gap-3 px-3.5 py-2.5 hover:bg-bg-hover',
                  ticked.length > 0 && !isTicked && 'opacity-50',
                )}
                title={project.detail ?? undefined}
              >
                <Checkbox
                  aria-label={project.projectLabel}
                  checked={isTicked}
                  onChange={() => onToggle(key)}
                />
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="flex min-w-0 items-center gap-2">
                    <SeriesSwatch colorIndex={colorByKey.get(key)} />
                    <span className="truncate text-sm font-medium text-text-primary">
                      {project.projectLabel}
                    </span>
                  </span>
                  {pinned ? null : <ProjectFacts project={project} />}
                </span>
                <span className="hidden w-24 shrink-0 @min-[640px]/usage:block">
                  <ShareBar
                    fraction={max === 0 ? 0 : value / max}
                    colorIndex={colorByKey.get(key)}
                  />
                </span>
                <span className="w-16 shrink-0 text-right text-xs text-text-tertiary tabular-nums">
                  {metric === 'cost'
                    ? formatTokenCount(bucket.tokens.total)
                    : formatUsd(totalCostUsd(bucket))}
                </span>
                <span className="w-20 shrink-0 text-right text-sm font-medium text-text-primary tabular-nums">
                  {formatMetric(value, metric)}
                </span>
              </label>
            </li>
          )
        })}
      </ul>
      {rows.length > LIST_PAGE_SIZE ? (
        <Button
          variant="ghost"
          size="xs"
          fullWidth
          radius="none"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? 'Show fewer' : `Show ${rows.length - LIST_PAGE_SIZE} more`}
        </Button>
      ) : null}
    </Panel>
  )
}

function ProjectFacts({ project }: { readonly project: UsageCostLayoutProject }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5 text-xs text-text-tertiary">
      <span className="rounded bg-bg-tertiary px-1.5">
        {project.sessionCount} session{project.sessionCount === 1 ? '' : 's'}
      </span>
      {project.worktreeCount > 0 ? (
        <span className="flex items-center gap-1 rounded bg-accent-fill/10 px-1.5 text-accent">
          <GitBranch aria-hidden="true" className="size-3" />
          {project.worktreeCount} worktree{project.worktreeCount === 1 ? '' : 's'}
        </span>
      ) : null}
    </span>
  )
}
