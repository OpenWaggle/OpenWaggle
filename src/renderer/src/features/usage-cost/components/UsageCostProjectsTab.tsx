import type { UsageCostQuery } from '@shared/types/usage-cost'
import { X } from 'lucide-react'
import { Button } from '@/shared/ui/Button'
import { useUsageCostProjects } from '../hooks/use-usage-cost-projects'
import { chartSeries, rankedProjectRows } from '../lib/usage-cost-projects'
import { useUsageCostPageStore } from '../state/usage-cost-page-store'
import { useUsageCostPreferencesStore } from '../state/usage-cost-preferences-store'
import { UsageCostProjectList } from './UsageCostProjectList'
import { UsageCostProjectsChart } from './UsageCostProjectsChart'
import { LayoutPlaceholder, UpdatingRegion } from './usage-cost-parts'

/** The Projects layout: the chart stacked by project, and the project list under it. */
export function UsageCostProjectsTab() {
  const { layout, metric, ticked, projects, chosen, bars, pinned } = useUsageCostProjects()
  const preset = useUsageCostPreferencesStore((state) => state.preset)
  const toggleProject = useUsageCostPageStore((state) => state.toggleProject)
  const clearTicked = useUsageCostPageStore((state) => state.clearTicked)
  const togglePinned = useUsageCostPageStore((state) => state.togglePinned)
  const unpin = useUsageCostPageStore((state) => state.unpin)
  const tall = useUsageCostPageStore((state) => state.tallChart)
  const toggleTallChart = useUsageCostPageStore((state) => state.toggleTallChart)

  if (layout.data === null) {
    return <LayoutPlaceholder errorMessage={layout.errorMessage} onRetry={layout.retry} />
  }
  if (projects.every((project) => project.tokens.total === 0)) {
    return <UsageCostEmptyState preset={preset} />
  }

  const series = chartSeries(chosen, bars, metric)
  const colorByKey = new Map(series.map((layer) => [layer.key, layer.colorIndex]))
  const chosenName =
    ticked.length === 0
      ? 'All projects'
      : ticked.length === 1
        ? (chosen[0]?.projectLabel ?? '1 project')
        : `${ticked.length} projects`

  return (
    <UpdatingRegion isUpdating={layout.isUpdating}>
      <section aria-label="Daily usage" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-medium text-text-secondary">
            {metric === 'cost' ? 'Daily spend' : 'Daily tokens'} · {chosenName}
          </h2>
          {pinned === null ? null : (
            <span className="flex items-center gap-1 rounded-full bg-accent-fill/10 py-0.5 pr-0.5 pl-2.5 text-xs text-accent">
              {pinned.label}
              <Button
                variant="unstyled"
                size="none"
                radius="full"
                aria-label={`Unpin ${pinned.label}`}
                onClick={unpin}
                className="p-0.5 hover:bg-accent-fill/20"
              >
                <X aria-hidden="true" className="size-3" />
              </Button>
            </span>
          )}
          <span className="flex-1" />
          {ticked.length > 0 ? (
            <Button variant="ghost" size="xs" onClick={clearTicked}>
              Show all projects
            </Button>
          ) : null}
          <Button variant="ghost" size="xs" aria-pressed={tall} onClick={toggleTallChart}>
            Bigger chart
          </Button>
        </div>
        <UsageCostProjectsChart
          bars={bars}
          series={series}
          metric={metric}
          pinnedKey={pinned?.key ?? null}
          tall={tall}
          onTogglePin={togglePinned}
        />
        <p className="text-xs text-text-tertiary">
          Point at a bar for its breakdown · press it to pin it · tick projects below to compare
          them
        </p>
      </section>
      <section aria-label="Projects" className="flex flex-col gap-2">
        <h2 className="text-sm font-medium text-text-secondary">
          {pinned === null ? 'By project' : `Projects on ${pinned.label}`}
        </h2>
        <UsageCostProjectList
          rows={rankedProjectRows(projects, pinned?.days ?? null, metric)}
          metric={metric}
          ticked={ticked}
          colorByKey={colorByKey}
          pinned={pinned !== null}
          onToggle={toggleProject}
        />
      </section>
    </UpdatingRegion>
  )
}

function UsageCostEmptyState({ preset }: { readonly preset: UsageCostQuery['preset'] }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-border bg-bg-secondary px-6 py-12 text-center">
      <p className="text-sm font-medium text-text-primary">No spending in this window</p>
      <p className="mt-2 max-w-md text-sm text-text-tertiary">
        Usage &amp; Cost counts every Pi session on this machine — OpenWaggle windows and pi in a
        terminal. Run an agent, then come back: the {preset === 'all' ? 'all-time' : preset} window
        will fill in.
      </p>
    </div>
  )
}
