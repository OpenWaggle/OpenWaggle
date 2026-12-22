import type { UsageCostQuery, UsageCostSessionOrigin } from '@shared/types/usage-cost'
import type { UsageCostDayBucket } from './usage-cost-buckets'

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
