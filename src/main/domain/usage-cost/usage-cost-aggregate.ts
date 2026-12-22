import type {
  UsageCostDay,
  UsageCostModelRow,
  UsageCostProjectRow,
  UsageCostQuery,
  UsageCostSessionQuery,
  UsageCostSessionRow,
  UsageCostView,
} from '@shared/types/usage-cost'
import {
  addUsageCostBucket,
  type MutableUsageCostBucket,
  newUsageCostBucket,
  rangeStartForPreset,
  type UsageCostDayBucket,
  usageCostDayWindow,
} from './usage-cost-session'
import {
  type AggregateUsageCostViewInput,
  displayPath,
  NO_PROJECT_KEY,
  projectIdentityFor,
  projectPathOfKey,
  sessionMatchesOrigin,
  type UsageCostDisplayContext,
  type UsageCostScanSession,
} from './usage-cost-session'

export type { UsageCostRecord, UsageCostRecordTokens } from './usage-cost-record'
export { localDayKey, rangeStartForPreset, summarizeUsageRecords } from './usage-cost-session'
export {
  type AggregateUsageCostViewInput,
  USAGE_COST_TOOLS_MODEL_ID,
  USAGE_COST_TOOLS_MODEL_PROVIDER,
  type UsageCostDisplayContext,
  type UsageCostManagedWorktree,
  type UsageCostScanSession,
  type UsageCostScanStats,
} from './usage-cost-session'

/**
 * The Usage & Cost view (`usage-cost:get-view`) and its session drill-down
 * (`usage-cost:get-sessions`), over each session's day buckets. Pure.
 */

function addKeyed<K>(
  map: Map<K, MutableUsageCostBucket>,
  key: K,
  bucket: UsageCostDayBucket,
  make: () => MutableUsageCostBucket,
) {
  const target = map.get(key) ?? make()
  addUsageCostBucket(target, bucket)
  map.set(key, target)
}

/**
 * Builds the Usage & Cost view for a query. Sessions with no usage in the range contribute
 * nothing; `sessionCount` counts sessions with usage in it after the origin filter.
 */
export function aggregateUsageCostView(
  input: AggregateUsageCostViewInput,
  query: UsageCostQuery,
  now: Date,
) {
  const inRange = usageCostDayWindow(query.preset, now)
  const totals = newUsageCostBucket()
  const dayBuckets = new Map<string, MutableUsageCostBucket>()
  const modelBuckets = new Map<string, UsageCostModelRow & MutableUsageCostBucket>()
  const projectBuckets = new Map<string, UsageCostProjectRow & MutableUsageCostBucket>()
  let sessionCount = 0

  for (const session of input.sessions) {
    if (!sessionMatchesOrigin(session.origin, query.origin)) continue
    const project = projectIdentityFor(session, input.display)
    let sessionHasUsage = false
    for (const bucket of session.buckets) {
      if (!inRange(bucket.day)) continue
      sessionHasUsage = true
      addUsageCostBucket(totals, bucket)
      addKeyed(dayBuckets, bucket.day, bucket, newUsageCostBucket)
      addKeyed(modelBuckets, `${bucket.provider}/${bucket.modelId}`, bucket, () => ({
        provider: bucket.provider,
        modelId: bucket.modelId,
        ...newUsageCostBucket(),
      }))
      addKeyed(projectBuckets, project.key, bucket, () => ({
        projectPath: projectPathOfKey(project.key),
        label: project.label,
        detail: project.detail,
        ...newUsageCostBucket(),
      }))
    }
    if (sessionHasUsage) sessionCount += 1
  }

  const days: UsageCostDay[] = [...dayBuckets.entries()]
    .map(([day, bucket]) => ({ day, ...bucket }))
    .sort((a, b) => a.day.localeCompare(b.day))
  const models: UsageCostModelRow[] = [...modelBuckets.values()].sort(
    (a, b) => b.tokens.total - a.tokens.total,
  )
  const projects: UsageCostProjectRow[] = [...projectBuckets.values()].sort(
    (a, b) => b.tokens.total - a.tokens.total,
  )

  return {
    query,
    generatedAtMs: now.getTime(),
    rangeStartMs: rangeStartForPreset(query.preset, now),
    rangeEndMs: now.getTime(),
    totals,
    unpricedShare: totals.tokens.total === 0 ? 0 : totals.unpricedTokens / totals.tokens.total,
    days,
    models,
    projects,
    sessionCount,
    scannedFiles: input.stats.scannedFiles,
    scannedFilesCached: input.stats.scannedFilesCached,
    scanDurationMs: input.stats.scanDurationMs,
  } satisfies UsageCostView
}

/**
 * Drill-down: the sessions behind the current filters, most recently active first. A session
 * matches when at least one of its in-range day buckets satisfies every selected dimension.
 */
export function selectUsageCostSessions(
  input: AggregateUsageCostViewInput,
  query: UsageCostSessionQuery,
  now: Date,
) {
  const rows: UsageCostSessionRow[] = []
  for (const session of input.sessions) {
    const row = sessionRowForQuery(session, query, input.display, now)
    if (row !== null) rows.push(row)
  }
  return rows.sort((a, b) => (b.lastActivityMs ?? 0) - (a.lastActivityMs ?? 0))
}

function sessionRowForQuery(
  session: UsageCostScanSession,
  query: UsageCostSessionQuery,
  display: UsageCostDisplayContext,
  now: Date,
) {
  if (!sessionMatchesOrigin(session.origin, query.origin)) return null
  const project = projectIdentityFor(session, display)
  if (query.projectPath !== undefined && project.key !== (query.projectPath ?? NO_PROJECT_KEY)) {
    return null
  }

  const inRange = usageCostDayWindow(query.preset, now)
  const merged = newUsageCostBucket()
  let hasUsage = false
  for (const bucket of session.buckets) {
    if (!inRange(bucket.day) || !bucketMatchesDrillDown(bucket, query)) continue
    addUsageCostBucket(merged, bucket)
    hasUsage = true
  }
  if (!hasUsage) return null

  return {
    sessionId: session.sessionId,
    title: session.title,
    file: session.file,
    projectLabel: project.label,
    displayCwd: session.cwd === null ? null : displayPath(session.cwd, display.homePath),
    origin: session.origin,
    startedAtMs: session.startedAtMs,
    lastActivityMs: session.lastActivityMs,
    ...merged,
  } satisfies UsageCostSessionRow
}

function bucketMatchesDrillDown(bucket: UsageCostDayBucket, query: UsageCostSessionQuery) {
  if (query.provider !== undefined && bucket.provider !== query.provider) return false
  if (query.modelId !== undefined && bucket.modelId !== query.modelId) return false
  if (query.day !== undefined && bucket.day !== query.day) return false
  return true
}
