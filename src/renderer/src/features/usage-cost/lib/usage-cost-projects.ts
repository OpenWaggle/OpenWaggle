import type { UsageCostBucket, UsageCostLayoutProject } from '@shared/types/usage-cost'
import type { UsageCostMetric } from '../state/usage-cost-preferences-store'
import { formatDayLabel, formatTokenCount, formatUsd, totalCostUsd } from './usage-cost-format'

/** The project key of sessions recorded without a working directory (`projectPath: null`). */
const NO_PROJECT_KEY = '\u0000no-working-directory'
/** Up to this many days the chart draws a bar per day; a longer range draws a bar per week. */
const MAX_DAILY_BARS = 120
const DAYS_PER_WEEK = 7
/** Projects drawn as their own colour in the chart; the rest stack as "Other projects". */
export const CHART_SERIES_LIMIT = 6
export const OTHER_SERIES_KEY = '\u0000other-projects'

export const EMPTY_BUCKET: UsageCostBucket = {
  tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  recordedCostUsd: 0,
  estimatedCostUsd: 0,
  unpricedTokens: 0,
}

/** How the page tells projects apart, in every layout. */
export function projectKey(projectPath: string | null) {
  return projectPath ?? NO_PROJECT_KEY
}

/** True when nothing is ticked or the project is ticked. */
export function isProjectShown(ticked: readonly string[], projectPath: string | null) {
  return ticked.length === 0 || ticked.includes(projectKey(projectPath))
}

export function addBuckets(left: UsageCostBucket, right: UsageCostBucket) {
  const sum: UsageCostBucket = {
    tokens: {
      input: left.tokens.input + right.tokens.input,
      output: left.tokens.output + right.tokens.output,
      cacheRead: left.tokens.cacheRead + right.tokens.cacheRead,
      cacheWrite: left.tokens.cacheWrite + right.tokens.cacheWrite,
      total: left.tokens.total + right.tokens.total,
    },
    recordedCostUsd: left.recordedCostUsd + right.recordedCostUsd,
    estimatedCostUsd: left.estimatedCostUsd + right.estimatedCostUsd,
    unpricedTokens: left.unpricedTokens + right.unpricedTokens,
  }
  return sum
}

export function sumBuckets(buckets: readonly UsageCostBucket[]) {
  return buckets.reduce(addBuckets, EMPTY_BUCKET)
}

export function metricValue(bucket: UsageCostBucket, metric: UsageCostMetric) {
  return metric === 'cost' ? totalCostUsd(bucket) : bucket.tokens.total
}

export function formatMetric(value: number, metric: UsageCostMetric) {
  return metric === 'cost' ? formatUsd(value) : formatTokenCount(value)
}

/** One bar of the chart: a day, or a week of days on a long range. */
export interface UsageCostChartBar {
  /** The bar's first day, which is also its pin key. */
  readonly key: string
  readonly label: string
  readonly days: readonly string[]
}

/** The chart's bars over the range's days, a week each when a bar per day would not fit. */
export function chartBars(days: readonly string[]) {
  if (days.length <= MAX_DAILY_BARS) {
    return days.map((day) => {
      const bar: UsageCostChartBar = { key: day, label: formatDayLabel(day), days: [day] }
      return bar
    })
  }
  const bars: UsageCostChartBar[] = []
  for (let start = 0; start < days.length; start += DAYS_PER_WEEK) {
    const week = days.slice(start, start + DAYS_PER_WEEK)
    const first = week[0]
    if (first !== undefined) {
      bars.push({ key: first, label: `Week of ${formatDayLabel(first)}`, days: week })
    }
  }
  return bars
}

/** A project's usage over some days, or over the whole range when `days` is null. */
export function projectBucket(project: UsageCostLayoutProject, days: readonly string[] | null) {
  if (days === null) return project
  const inDays = new Set(days)
  return sumBuckets(project.days.filter((day) => inDays.has(day.day)))
}

/** The ticked keys whose project is in `projects`. */
export function presentTicks(
  ticked: readonly string[],
  projects: readonly UsageCostLayoutProject[],
) {
  const present = new Set(projects.map((project) => projectKey(project.projectPath)))
  return ticked.filter((key) => present.has(key))
}

/** The ticked projects, or every project when none is ticked. */
export function chosenProjects(
  projects: readonly UsageCostLayoutProject[],
  ticked: readonly string[],
) {
  return projects.filter((project) => isProjectShown(ticked, project.projectPath))
}

/** The totals strip: the chosen projects over the range, or over the pinned bar's days. */
export function projectTotals(
  projects: readonly UsageCostLayoutProject[],
  days: readonly string[] | null,
) {
  return {
    bucket: sumBuckets(projects.map((project) => projectBucket(project, days))),
    sessionCount: projects.reduce((count, project) => count + project.sessionCount, 0),
    worktreeCount: projects.reduce((count, project) => count + project.worktreeCount, 0),
  }
}

/** One stacked layer of the chart: a project, or every project past the series limit. */
export interface UsageCostChartSeries {
  readonly key: string
  readonly label: string
  /** Index into the series colours; past the limit, the "Other projects" colour. */
  readonly colorIndex: number
  /** The layer's value on each bar, in bar order. */
  readonly values: readonly number[]
}

function barValues(
  project: UsageCostLayoutProject,
  bars: readonly UsageCostChartBar[],
  metric: UsageCostMetric,
) {
  const byDay = new Map(project.days.map((day) => [day.day, metricValue(day, metric)]))
  return bars.map((bar) => bar.days.reduce((sum, day) => sum + (byDay.get(day) ?? 0), 0))
}

/** The chart's layers: the largest chosen projects each, the rest together. */
export function chartSeries(
  projects: readonly UsageCostLayoutProject[],
  bars: readonly UsageCostChartBar[],
  metric: UsageCostMetric,
) {
  const ranked = [...projects].sort((a, b) => metricValue(b, metric) - metricValue(a, metric))
  const own = ranked.slice(0, CHART_SERIES_LIMIT).map((project, index) => {
    const layer: UsageCostChartSeries = {
      key: projectKey(project.projectPath),
      label: project.projectLabel,
      colorIndex: index,
      values: barValues(project, bars, metric),
    }
    return layer
  })
  const rest = ranked.slice(CHART_SERIES_LIMIT)
  if (rest.length === 0) return own
  const restValues = rest.map((project) => barValues(project, bars, metric))
  const other: UsageCostChartSeries = {
    key: OTHER_SERIES_KEY,
    label: `${rest.length} other project${rest.length === 1 ? '' : 's'}`,
    colorIndex: CHART_SERIES_LIMIT,
    values: bars.map((_, index) =>
      restValues.reduce((sum, values) => sum + (values[index] ?? 0), 0),
    ),
  }
  return [...own, other]
}

/** The project list: over the range, or only the projects with usage on the pinned bar. */
export function rankedProjectRows(
  projects: readonly UsageCostLayoutProject[],
  days: readonly string[] | null,
  metric: UsageCostMetric,
) {
  return projects
    .map((project) => ({ project, bucket: projectBucket(project, days) }))
    .filter((row) => days === null || row.bucket.tokens.total > 0)
    .sort((a, b) => metricValue(b.bucket, metric) - metricValue(a.bucket, metric))
}
