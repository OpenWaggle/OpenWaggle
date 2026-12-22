import type { UsageCostBucket, UsageCostLayoutModel } from '@shared/types/usage-cost'
import type { UsageCostMetric } from '../state/usage-cost-preferences-store'
import { totalCostUsd } from './usage-cost-format'
import { isProjectShown, metricValue, projectKey, sumBuckets } from './usage-cost-projects'

const TOKENS_PER_MILLION = 1_000_000
/** The project × model grid's size: the largest projects and models, so it stays readable. */
const GRID_MAX_PROJECTS = 8
const GRID_MAX_MODELS = 6

interface UsageCostModelUsage {
  readonly key: string
  readonly model: UsageCostLayoutModel
  /** The model's usage in the ticked projects, or all of it when none is ticked. */
  readonly bucket: UsageCostBucket
}

function modelKey(model: UsageCostLayoutModel) {
  return model.key
}

/** The providers a model row adds up, in the Host's order (most spend first), each once. */
export function modelProviders(model: UsageCostLayoutModel) {
  return [...new Set(model.variants.map((variant) => variant.provider))].join(' · ')
}

/** Every provider and model id of a row, for its tooltip. */
export function modelVariantsLabel(model: UsageCostLayoutModel) {
  return model.variants.map((variant) => `${variant.provider}/${variant.modelId}`).join('\n')
}

/** The models used in the ticked projects, largest first. */
export function modelRows(
  models: readonly UsageCostLayoutModel[],
  ticked: readonly string[],
  metric: UsageCostMetric,
) {
  return models
    .map((model) => {
      const row: UsageCostModelUsage = {
        key: modelKey(model),
        model,
        bucket:
          ticked.length === 0
            ? model
            : sumBuckets(
                model.projects.filter((project) => isProjectShown(ticked, project.projectPath)),
              ),
      }
      return row
    })
    .filter((row) => row.bucket.tokens.total > 0)
    .sort((a, b) => metricValue(b.bucket, metric) - metricValue(a.bucket, metric))
}

/** cacheRead / (input + cacheRead + cacheWrite), or null with no input tokens. */
export function cacheHitRate(tokens: UsageCostBucket['tokens']) {
  const input = tokens.input + tokens.cacheRead + tokens.cacheWrite
  return input === 0 ? null : tokens.cacheRead / input
}

/** Spend per million tokens, or null when none of the tokens has a price. */
export function costPerMillionTokens(bucket: UsageCostBucket) {
  const priced = bucket.tokens.total - bucket.unpricedTokens
  if (priced <= 0) return null
  return (totalCostUsd(bucket) / priced) * TOKENS_PER_MILLION
}

interface UsageCostGridProject {
  readonly key: string
  readonly label: string
  /** The project's value under each of the grid's models, in column order. */
  readonly cells: readonly number[]
}

/** The project × model grid: the largest shown projects against the largest shown models. */
export function projectModelGrid(
  rows: readonly UsageCostModelUsage[],
  ticked: readonly string[],
  metric: UsageCostMetric,
) {
  const columns = rows.slice(0, GRID_MAX_MODELS)
  const totals = new Map<string, { label: string; value: number }>()
  for (const row of rows) {
    for (const project of row.model.projects) {
      if (!isProjectShown(ticked, project.projectPath)) continue
      const key = projectKey(project.projectPath)
      const value = (totals.get(key)?.value ?? 0) + metricValue(project, metric)
      totals.set(key, { label: project.projectLabel, value })
    }
  }
  const projects = [...totals.entries()]
    .sort(([, a], [, b]) => b.value - a.value)
    .slice(0, GRID_MAX_PROJECTS)
    .map(([key, { label }]) => {
      const project: UsageCostGridProject = {
        key,
        label,
        cells: columns.map((column) => {
          const cell = column.model.projects.find((entry) => projectKey(entry.projectPath) === key)
          return cell ? metricValue(cell, metric) : 0
        }),
      }
      return project
    })
  const max = Math.max(0, ...projects.flatMap((project) => project.cells))
  return { columns, projects, max }
}
