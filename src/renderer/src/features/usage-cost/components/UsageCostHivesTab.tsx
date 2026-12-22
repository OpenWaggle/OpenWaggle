import type { UsageCostBucket } from '@shared/types/usage-cost'
import { GitBranch } from 'lucide-react'
import type { ReactNode } from 'react'
import { useHivesLayout } from '../hooks/use-usage-cost-layout'
import { formatMetric, isProjectShown, metricValue } from '../lib/usage-cost-projects'
import { useUsageCostPageStore } from '../state/usage-cost-page-store'
import {
  type UsageCostMetric,
  useUsageCostPreferencesStore,
} from '../state/usage-cost-preferences-store'
import { LayoutPlaceholder, Panel, ShareBar, UpdatingRegion } from './usage-cost-parts'

const ORIGIN_LABELS = {
  openwaggle: 'OpenWaggle',
  'other-pi-clients': 'pi CLI & other',
} as const

function byMetric<Row extends UsageCostBucket>(rows: readonly Row[], metric: UsageCostMetric) {
  return [...rows].sort((a, b) => metricValue(b, metric) - metricValue(a, metric))
}

/** The Hives & sessions layout: each Hive with its Workers counted in, and the costliest sessions. */
export function UsageCostHivesTab() {
  const layout = useHivesLayout()
  const ticked = useUsageCostPageStore((state) => state.ticked)
  const metric = useUsageCostPreferencesStore((state) => state.metric)
  if (layout.data === null) {
    return <LayoutPlaceholder errorMessage={layout.errorMessage} onRetry={layout.retry} />
  }
  const hives = byMetric(
    layout.data.hives.filter((hive) => isProjectShown(ticked, hive.projectPath)),
    metric,
  )
  const sessions = byMetric(
    layout.data.sessions.filter((session) => isProjectShown(ticked, session.projectPath)),
    metric,
  )
  const maxHive = Math.max(0, ...hives.map((hive) => metricValue(hive, metric)))

  return (
    <UpdatingRegion isUpdating={layout.isUpdating}>
      <div className="grid grid-cols-1 gap-5 @min-[900px]/usage:grid-cols-2">
        <UsageList
          label="Hives"
          heading="Hives · Queen and Workers together"
          empty="No Hives in these projects."
        >
          {hives.map((hive) => (
            <UsageListItem
              key={hive.rootSessionId}
              title={hive.title ?? 'Untitled Hive'}
              value={formatMetric(metricValue(hive, metric), metric)}
              detail={`${hive.projectLabel} · Queen + ${hive.workerCount} Worker${hive.workerCount === 1 ? '' : 's'}`}
            >
              <ShareBar
                fraction={maxHive === 0 ? 0 : metricValue(hive, metric) / maxHive}
                colorIndex={0}
              />
            </UsageListItem>
          ))}
        </UsageList>
        <UsageList
          label="Most expensive sessions"
          heading="Most expensive sessions"
          empty="No sessions in these projects."
        >
          {sessions.map((session) => (
            <UsageListItem
              key={session.file}
              title={session.title ?? 'Untitled session'}
              value={formatMetric(metricValue(session, metric), metric)}
              detail={
                <>
                  {session.projectLabel}
                  {session.worktreeBranch === null ? null : (
                    <span className="inline-flex min-w-0 items-center gap-1">
                      {' · '}
                      <GitBranch aria-hidden="true" className="size-3 shrink-0" />
                      <span className="truncate">{session.worktreeBranch}</span>
                    </span>
                  )}
                  {` · ${ORIGIN_LABELS[session.origin]}`}
                </>
              }
            />
          ))}
        </UsageList>
      </div>
    </UpdatingRegion>
  )
}

function UsageList({
  label,
  heading,
  empty,
  children,
}: {
  readonly label: string
  readonly heading: string
  readonly empty: string
  readonly children: readonly ReactNode[]
}) {
  return (
    <section aria-label={label} className="flex min-w-0 flex-col gap-2">
      <h2 className="text-sm font-medium text-text-secondary">{heading}</h2>
      <Panel>
        {children.length === 0 ? (
          <p className="px-3 py-5 text-center text-xs text-text-tertiary">{empty}</p>
        ) : (
          <ul className="divide-y divide-border">{children}</ul>
        )}
      </Panel>
    </section>
  )
}

function UsageListItem({
  title,
  value,
  detail,
  children,
}: {
  readonly title: string
  readonly value: string
  readonly detail: ReactNode
  readonly children?: ReactNode
}) {
  return (
    <li className="flex flex-col gap-1 px-3 py-2.5">
      <span className="flex items-center gap-3">
        <span className="min-w-0 flex-1 truncate text-sm text-text-primary">{title}</span>
        <span className="shrink-0 text-sm font-medium text-text-primary tabular-nums">{value}</span>
      </span>
      <span className="flex min-w-0 items-center gap-1 truncate text-xs text-text-tertiary">
        {detail}
      </span>
      {children}
    </li>
  )
}
