/**
 * How a day keeps its `visualization.shown` events (ADR 0111): apart from the Run events, so each
 * has its own daily cap, and only when the endpoint's own validation would accept them.
 */
import type { UsageStatisticsValue } from '@shared/usage-statistics/contract'
import {
  usageStatisticsEpochDay,
  validateUsageStatisticsEvent,
} from '@shared/usage-statistics/validation'
import type { UsageStatisticsDay } from './usage-statistics-observations'

/** Properties of one `visualization.shown` event, checked against the contract when recorded. */
export type UsageStatisticsVisualizationShownProperties = Readonly<
  Record<string, UsageStatisticsValue>
>

/** One completed day is one request of at most 300 events, which this keeps room for. */
export const USAGE_STATISTICS_MAX_VISUALIZATIONS_PER_DAY = 100

const VALIDATION_DAY = '2026-01-01'
const VALIDATION_EPOCH_DAY = usageStatisticsEpochDay(VALIDATION_DAY) ?? 0

/** Whether the endpoint's own validation would accept these properties: fields, values, conditions. */
function visualizationShownPropertiesAreValid(
  properties: UsageStatisticsVisualizationShownProperties,
) {
  return validateUsageStatisticsEvent(
    { name: 'visualization.shown', day: VALIDATION_DAY, properties },
    VALIDATION_EPOCH_DAY,
  ).ok
}

/** The day with one more visualization, or unchanged when it is invalid or the day is full. */
export function withVisualization(
  day: UsageStatisticsDay,
  properties: UsageStatisticsVisualizationShownProperties,
) {
  const visualizations = day.visualizations ?? []
  if (visualizations.length >= USAGE_STATISTICS_MAX_VISUALIZATIONS_PER_DAY) return day
  if (!visualizationShownPropertiesAreValid(properties)) return day
  return { ...day, visualizations: [...visualizations, properties] } satisfies UsageStatisticsDay
}

/** The GUI's and the Session Host's visualizations of one day, within the cap. */
export function mergedVisualizations(
  left: readonly UsageStatisticsVisualizationShownProperties[] | undefined,
  right: readonly UsageStatisticsVisualizationShownProperties[] | undefined,
) {
  const visualizations = [...(left ?? []), ...(right ?? [])].slice(
    0,
    USAGE_STATISTICS_MAX_VISUALIZATIONS_PER_DAY,
  )
  return visualizations.length > 0 ? { visualizations } : {}
}
