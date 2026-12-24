import { cn } from '@/shared/lib/cn'
import { useModelsLayout } from '../hooks/use-usage-cost-layout'
import { useShownTicks } from '../hooks/use-usage-cost-projects'
import { formatPercent, formatTokenCount, formatUsd, totalCostUsd } from '../lib/usage-cost-format'
import {
  cacheHitRate,
  costPerMillionTokens,
  modelProviders,
  modelRows,
  modelVariantsLabel,
  projectModelGrid,
} from '../lib/usage-cost-models'
import { formatMetric } from '../lib/usage-cost-projects'
import {
  type UsageCostMetric,
  useUsageCostPreferencesStore,
} from '../state/usage-cost-preferences-store'
import { LayoutPlaceholder, Panel, UpdatingRegion } from './usage-cost-parts'

const NO_VALUE = '—'
/** Model, tokens, cache hit, cost per million tokens and spend. */
const MODEL_COLUMNS = 5
/** Grid cell shades, lightest first; a cell takes the step its share of the largest cell reaches. */
const HEAT_CLASSES = [
  'bg-accent-fill/10',
  'bg-accent-fill/20',
  'bg-accent-fill/35',
  'bg-accent-fill/50',
  'bg-accent-fill/70 text-on-accent',
  'bg-accent-fill/90 text-on-accent',
] as const

function heatClass(value: number, max: number) {
  if (value === 0 || max === 0) return 'text-text-tertiary'
  // A square root keeps small cells visible next to one dominant cell.
  const step = Math.floor(Math.sqrt(value / max) * (HEAT_CLASSES.length - 1))
  return HEAT_CLASSES[step] ?? HEAT_CLASSES[0]
}

/** The Models layout: every model of the ticked projects, and a project × model grid. */
export function UsageCostModelsTab() {
  const layout = useModelsLayout()
  const ticked = useShownTicks()
  const metric = useUsageCostPreferencesStore((state) => state.metric)
  if (layout.data === null) {
    return <LayoutPlaceholder errorMessage={layout.errorMessage} onRetry={layout.retry} />
  }
  const rows = modelRows(layout.data.models, ticked, metric)
  const grid = projectModelGrid(rows, ticked, metric)

  return (
    <UpdatingRegion isUpdating={layout.isUpdating}>
      <section aria-label="Models" className="flex flex-col gap-2">
        <h2 className="text-sm font-medium text-text-secondary">By model</h2>
        <Panel className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-text-tertiary">
              <tr className="border-b border-border">
                {/* The model column takes the room the number columns leave, so names stay readable. */}
                <th scope="col" className="w-full px-3 py-2 text-left font-normal">
                  Model
                </th>
                <th scope="col" className="px-3 py-2 text-right font-normal whitespace-nowrap">
                  Tokens
                </th>
                <th scope="col" className="px-3 py-2 text-right font-normal whitespace-nowrap">
                  Cache hit
                </th>
                <th scope="col" className="px-3 py-2 text-right font-normal whitespace-nowrap">
                  $ / M tokens
                </th>
                <th scope="col" className="px-3 py-2 text-right font-normal whitespace-nowrap">
                  Spend
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={MODEL_COLUMNS}
                    className="px-3 py-5 text-center text-xs text-text-tertiary"
                  >
                    No model use in the ticked projects.
                  </td>
                </tr>
              ) : null}
              {rows.map(({ key, model, bucket }) => {
                const hitRate = cacheHitRate(bucket.tokens)
                const perMillion = costPerMillionTokens(bucket)
                return (
                  <tr key={key}>
                    <th scope="row" className="max-w-0 px-3 py-2 text-left font-normal">
                      <span
                        className="block truncate text-text-primary"
                        title={modelVariantsLabel(model)}
                      >
                        {model.name}
                      </span>
                      <span className="block truncate text-xs text-text-tertiary">
                        {modelProviders(model)}
                      </span>
                    </th>
                    <td className="px-3 py-2 text-right text-text-tertiary tabular-nums">
                      {formatTokenCount(bucket.tokens.total)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {hitRate === null ? NO_VALUE : formatPercent(hitRate)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {perMillion === null ? NO_VALUE : formatUsd(perMillion)}
                    </td>
                    <td className="px-3 py-2 text-right font-medium text-text-primary tabular-nums">
                      {formatUsd(totalCostUsd(bucket))}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </Panel>
      </section>
      {grid.projects.length > 0 ? <ProjectModelGrid grid={grid} metric={metric} /> : null}
    </UpdatingRegion>
  )
}

/** The largest projects against the largest models, each cell shaded by its share. */
function ProjectModelGrid({
  grid,
  metric,
}: {
  readonly grid: ReturnType<typeof projectModelGrid>
  readonly metric: UsageCostMetric
}) {
  return (
    <section aria-label="By project and model" className="flex flex-col gap-2">
      <h2 className="text-sm font-medium text-text-secondary">
        {metric === 'cost' ? 'Spend' : 'Tokens'} by project and model
      </h2>
      <div className="overflow-x-auto">
        <table className="border-separate border-spacing-1 text-xs">
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">Project</span>
              </th>
              {grid.columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  title={modelVariantsLabel(column.model)}
                  className="max-w-28 truncate px-2 text-right font-normal text-text-tertiary"
                >
                  {column.model.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grid.projects.map((project) => (
              <tr key={project.key}>
                <th
                  scope="row"
                  className="max-w-40 truncate pr-2 text-left font-normal text-text-secondary"
                >
                  {project.label}
                </th>
                {project.cells.map((value, index) => (
                  <td
                    key={grid.columns[index]?.key ?? index}
                    className={cn(
                      'min-w-16 rounded px-2 py-1.5 text-right tabular-nums',
                      heatClass(value, grid.max),
                    )}
                  >
                    {value === 0 ? NO_VALUE : formatMetric(value, metric)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
