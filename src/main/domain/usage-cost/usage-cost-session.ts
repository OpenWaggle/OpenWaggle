import type {
  UsageCostBucket,
  UsageCostQuery,
  UsageCostSessionOrigin,
} from '@shared/types/usage-cost'
import type { UsageCostRecord } from './usage-cost-record'

/**
 * A session's usage summed per local day, provider and model: what the scanner keeps of a session
 * file instead of its records, so a long history stays small and can be stored between runs.
 */
export interface UsageCostDayBucket extends UsageCostBucket {
  /** Local-timezone day, `YYYY-MM-DD`. */
  readonly day: string
  readonly provider: string
  readonly modelId: string
}

interface MutableTokens {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  total: number
}

export interface MutableUsageCostBucket {
  tokens: MutableTokens
  recordedCostUsd: number
  estimatedCostUsd: number
  unpricedTokens: number
}

const ISO_MONTH_OFFSET = 1
const DAY_KEY_PAD = 2
const PRESET_DAYS = { '7d': 7, '30d': 30, '90d': 90 } as const

export function newUsageCostBucket() {
  return {
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    recordedCostUsd: 0,
    estimatedCostUsd: 0,
    unpricedTokens: 0,
  } satisfies MutableUsageCostBucket
}

/** Most spend first, then most tokens: unpriced usage still ranks. */
export function byUsageCostSpend(a: UsageCostBucket, b: UsageCostBucket) {
  const spend = (bucket: UsageCostBucket) => bucket.recordedCostUsd + bucket.estimatedCostUsd
  return spend(b) - spend(a) || b.tokens.total - a.tokens.total
}

/** Adds a bucket's sums, Cost tier by Cost tier, into `target`. */
export function addUsageCostBucket(target: MutableUsageCostBucket, bucket: UsageCostBucket) {
  target.tokens.input += bucket.tokens.input
  target.tokens.output += bucket.tokens.output
  target.tokens.cacheRead += bucket.tokens.cacheRead
  target.tokens.cacheWrite += bucket.tokens.cacheWrite
  target.tokens.total += bucket.tokens.total
  target.recordedCostUsd += bucket.recordedCostUsd
  target.estimatedCostUsd += bucket.estimatedCostUsd
  target.unpricedTokens += bucket.unpricedTokens
}

/** A record as a one-record bucket: its cost goes to exactly one Cost tier. */
function recordBucket(record: UsageCostRecord) {
  const bucket = newUsageCostBucket()
  bucket.tokens.input = record.tokens.input
  bucket.tokens.output = record.tokens.output
  bucket.tokens.cacheRead = record.tokens.cacheRead
  bucket.tokens.cacheWrite = record.tokens.cacheWrite
  bucket.tokens.total = record.totalTokens
  if (record.recordedCostUsd !== null) {
    bucket.recordedCostUsd = record.recordedCostUsd
    return bucket
  }
  if (record.estimatedCostUsd !== null) {
    bucket.estimatedCostUsd = record.estimatedCostUsd
    return bucket
  }
  bucket.unpricedTokens = record.totalTokens
  return bucket
}

/** Sums records per local day, provider and model. */
export function summarizeUsageRecords(records: Iterable<UsageCostRecord>) {
  const buckets = new Map<
    string,
    MutableUsageCostBucket & Omit<UsageCostDayBucket, keyof UsageCostBucket>
  >()
  for (const record of records) {
    const day = localDayKey(record.timestampMs)
    const key = `${day}\u0000${record.provider}\u0000${record.modelId}`
    const bucket = buckets.get(key) ?? {
      day,
      provider: record.provider,
      modelId: record.modelId,
      ...newUsageCostBucket(),
    }
    addUsageCostBucket(bucket, recordBucket(record))
    buckets.set(key, bucket)
  }
  const result: UsageCostDayBucket[] = [...buckets.values()]
  return result
}

function dayKeyOf(date: Date) {
  const month = String(date.getMonth() + ISO_MONTH_OFFSET).padStart(DAY_KEY_PAD, '0')
  const day = String(date.getDate()).padStart(DAY_KEY_PAD, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

/** The local-timezone `YYYY-MM-DD` day of a time, so days match the user's calendar across DST. */
export function localDayKey(timestampMs: number) {
  return dayKeyOf(new Date(timestampMs))
}

function dateOfDayKey(dayKey: string) {
  const [year = 0, month = 1, day = 1] = dayKey.split('-').map(Number)
  return new Date(year, month - ISO_MONTH_OFFSET, day)
}

/** The day key `days` local days after `dayKey` (before it when negative). */
export function addLocalDays(dayKey: string, days: number) {
  const date = dateOfDayKey(dayKey)
  date.setDate(date.getDate() + days)
  return dayKeyOf(date)
}

/** Every day key from `first` to `last`, both included, ascending. */
export function localDaysBetween(first: string, last: string) {
  const days: string[] = []
  for (let day = first; day <= last; day = addLocalDays(day, 1)) days.push(day)
  return days
}

/** The first day of a range: N local calendar days ending today, or `null` for All time. */
export function rangeStartDayForPreset(preset: UsageCostQuery['preset'], now: Date) {
  if (preset === 'all') return null
  return addLocalDays(localDayKey(now.getTime()), 1 - PRESET_DAYS[preset])
}

/** Start of the range's first local day in epoch ms, or `null` for All time. */
export function rangeStartForPreset(preset: UsageCostQuery['preset'], now: Date) {
  const startDay = rangeStartDayForPreset(preset, now)
  return startDay === null ? null : dateOfDayKey(startDay).getTime()
}

/** The day test of a range: from its first day through today. */
export function usageCostDayWindow(preset: UsageCostQuery['preset'], now: Date) {
  const startDay = rangeStartDayForPreset(preset, now)
  const today = localDayKey(now.getTime())
  return (day: string) => day <= today && (startDay === null || day >= startDay)
}

/**
 * A scanned Pi session file as the Usage & Cost view reads it, and how the view names the project
 * it belongs to. Pure: the adapter produces sessions, the aggregates answer queries.
 */

export interface UsageCostScanSession {
  readonly file: string
  readonly sessionId: string | null
  /** The latest Pi `/name`, else the first prompt, shortened; `null` when there is neither. */
  readonly title: string | null
  readonly cwd: string | null
  /** Owning project resolved from the cwd (a git worktree's primary repository, a temporary root, a known project), or `null` when the cwd stands alone. */
  readonly resolvedProjectPath: string | null
  readonly origin: UsageCostSessionOrigin
  readonly startedAtMs: number | null
  readonly lastActivityMs: number | null
  /** Usage per local day, provider and model. */
  readonly buckets: readonly UsageCostDayBucket[]
}

/**
 * A managed worktree and the project OpenWaggle made it for, from its Workspace record. The record
 * outlives the folder, so it still names the project after the worktree and its `.git` pointer
 * are removed.
 */
export interface UsageCostManagedWorktree {
  readonly workingPath: string
  readonly projectPath: string
}

export interface UsageCostScanStats {
  readonly scannedFiles: number
  readonly scannedFilesCached: number
  readonly scanDurationMs: number
}

/** Display context for labels and privacy-aware paths, composed from settings in the handler. */
export interface UsageCostDisplayContext {
  /** The machine's home directory; paths under it are abbreviated to `~/…`. */
  readonly homePath: string
  /** Roots whose sessions group under the 'Temporary directory' label. */
  readonly temporaryRoots: readonly string[]
  /** OpenWaggle project display names by project path. */
  readonly displayNames: Readonly<Record<string, string>>
}

export interface AggregateUsageCostViewInput {
  readonly sessions: readonly UsageCostScanSession[]
  readonly stats: UsageCostScanStats
  /**
   * Pi's name of each `provider/model`, without a region suffix: the Models layout lists the
   * models one name shares as one row. A model Pi does not know keeps its id.
   */
  readonly modelNames?: Readonly<Record<string, string>>
  /** Display context the pure layer needs to render labels without exposing absolute paths. */
  readonly display: UsageCostDisplayContext
}

export const USAGE_COST_TOOLS_MODEL_PROVIDER = 'pi'
export const USAGE_COST_TOOLS_MODEL_ID = 'tools/summaries'

export const NO_PROJECT_KEY = '\u0000null'
const TEMPORARY_DIRECTORY_LABEL = 'Temporary directory'
const UNKNOWN_LOCATION_LABEL = 'Unknown location'

export function sessionMatchesOrigin(
  origin: UsageCostSessionOrigin,
  filter: UsageCostQuery['origin'],
) {
  return filter === 'all' || origin === filter
}

function leafDirectoryName(directory: string) {
  const trimmed = directory.length > 1 ? directory.replace(/[/\\]+$/, '') : directory
  const index = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  return index === -1 ? trimmed : trimmed.slice(index + 1)
}

/** Privacy rule (CONTEXT.md: Usage & Cost view): never display a raw absolute path. */
export function displayPath(directory: string, homePath: string) {
  if (homePath === '') return leafDirectoryName(directory)
  if (directory === homePath) return '~'
  for (const separator of ['/', '\\']) {
    const prefix = `${homePath}${separator}`
    if (directory.startsWith(prefix)) return `~/${directory.slice(prefix.length)}`
  }
  return leafDirectoryName(directory)
}

/** The project a session is grouped under: its key, label and display path. */
export function projectIdentityFor(
  session: UsageCostScanSession,
  display: UsageCostDisplayContext,
) {
  const key = session.resolvedProjectPath ?? session.cwd
  if (key === null) return { key: NO_PROJECT_KEY, label: UNKNOWN_LOCATION_LABEL, detail: null }
  if (display.temporaryRoots.includes(key)) {
    return { key, label: TEMPORARY_DIRECTORY_LABEL, detail: null }
  }
  return {
    key,
    label: display.displayNames[key] ?? leafDirectoryName(key),
    detail: displayPath(key, display.homePath),
  }
}

/** The project key as the wire carries it: `null` for sessions without a working directory. */
export function projectPathOfKey(key: string) {
  return key === NO_PROJECT_KEY ? null : key
}

/**
 * Whether a session ran in a worktree of its project: a folder outside the project folder that
 * still counts toward it. A temporary directory or a stand-alone cwd is its own key, never one.
 */
export function ranInWorktree(session: UsageCostScanSession) {
  const { cwd, resolvedProjectPath: project } = session
  if (cwd === null || project === null || cwd === project) return false
  return !cwd.startsWith(`${project}/`) && !cwd.startsWith(`${project}\\`)
}
