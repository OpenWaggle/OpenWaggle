import { chartBars, chosenProjects } from '../lib/usage-cost-projects'
import { useUsageCostPageStore } from '../state/usage-cost-page-store'
import { useUsageCostPreferencesStore } from '../state/usage-cost-preferences-store'
import { useProjectsLayout } from './use-usage-cost-layout'

/**
 * The Projects layout as the page shows it: the chart's bars, the pinned bar (null when nothing is
 * pinned or the pinned bar left the range) and the projects the ticks choose.
 */
export function useUsageCostProjects() {
  const layout = useProjectsLayout()
  const metric = useUsageCostPreferencesStore((state) => state.metric)
  const ticked = useUsageCostPageStore((state) => state.ticked)
  const pinnedKey = useUsageCostPageStore((state) => state.pinned)
  const projects = layout.data?.projects ?? []
  const bars = chartBars(layout.data?.days ?? [])
  const pinned = bars.find((bar) => bar.key === pinnedKey) ?? null
  return {
    layout,
    metric,
    ticked,
    projects,
    chosen: chosenProjects(projects, ticked),
    bars,
    pinned,
  }
}
