/**
 * Lightweight synchronous span attribution for Session Host event-loop stalls (#691).
 *
 * Uses no `async_hooks` and no CPU profiler: hot synchronous chokepoints push a static phase
 * name and record spans >= 50 ms into a fixed-size ring buffer. Only static phase labels and
 * numeric metrics are stored — never SQL values, file paths, prompts, or PII.
 */

export const DEFAULT_SYNC_STALL_THRESHOLD_MS = 50
export const DEFAULT_MAX_SYNC_STALL_SPANS = 12
const MAX_SQL_IDENTIFIER_LENGTH = 64

export interface SyncStallSpanMetrics {
  readonly count?: number
  readonly bytes?: number
  readonly detail?: string
}

export interface SyncStallSpan extends SyncStallSpanMetrics {
  readonly phase: string
  readonly durationMs: number
}

export interface SyncStallTrackerOptions {
  readonly thresholdMs?: number
  readonly maxSpans?: number
  readonly now?: () => number
}

function buildSpan(phase: string, durationMs: number, metrics?: SyncStallSpanMetrics) {
  return {
    phase,
    durationMs: Math.round(durationMs),
    ...(metrics?.count === undefined ? {} : { count: metrics.count }),
    ...(metrics?.bytes === undefined ? {} : { bytes: metrics.bytes }),
    ...(metrics?.detail === undefined ? {} : { detail: metrics.detail }),
  } satisfies SyncStallSpan
}

export class SyncStallTracker {
  private readonly thresholdMs: number
  private readonly maxSpans: number
  private readonly now: () => number
  private readonly activeStack: string[] = []
  private readonly ring: (SyncStallSpan | undefined)[] = []
  private writeIndex = 0
  private count = 0

  constructor(options: SyncStallTrackerOptions = {}) {
    this.thresholdMs = options.thresholdMs ?? DEFAULT_SYNC_STALL_THRESHOLD_MS
    this.maxSpans = Math.max(1, options.maxSpans ?? DEFAULT_MAX_SYNC_STALL_SPANS)
    this.now = options.now ?? (() => performance.now())
  }

  record(phase: string, durationMs: number, metrics?: SyncStallSpanMetrics) {
    if (durationMs < this.thresholdMs) return
    this.ring[this.writeIndex] = buildSpan(phase, durationMs, metrics)
    this.writeIndex = (this.writeIndex + 1) % this.maxSpans
    if (this.count < this.maxSpans) this.count += 1
  }

  measure<A>(
    phase: string,
    run: () => A,
    metrics?: SyncStallSpanMetrics | ((result: A) => SyncStallSpanMetrics | undefined),
  ) {
    this.activeStack.push(phase)
    const startedAt = this.now()
    try {
      const result = run()
      const durationMs = this.now() - startedAt
      if (durationMs >= this.thresholdMs) {
        const resolved = typeof metrics === 'function' ? metrics(result) : metrics
        this.record(phase, durationMs, resolved)
      }
      return result
    } catch (error) {
      const durationMs = this.now() - startedAt
      if (durationMs >= this.thresholdMs) {
        this.record(phase, durationMs, typeof metrics === 'function' ? undefined : metrics)
      }
      throw error
    } finally {
      this.popPhase(phase)
    }
  }

  start(phase: string) {
    this.activeStack.push(phase)
    const startedAt = this.now()
    let ended = false
    return (metrics?: SyncStallSpanMetrics) => {
      if (ended) return 0
      ended = true
      this.popPhase(phase)
      const durationMs = this.now() - startedAt
      if (durationMs >= this.thresholdMs) this.record(phase, durationMs, metrics)
      return durationMs
    }
  }

  activePhases() {
    return [...this.activeStack]
  }

  drain() {
    if (this.count === 0) return []
    const startIndex = this.count < this.maxSpans ? 0 : this.writeIndex
    const drained: SyncStallSpan[] = []
    for (let offset = 0; offset < this.count; offset += 1) {
      const span = this.ring[(startIndex + offset) % this.maxSpans]
      if (span) drained.push(span)
    }
    this.clear()
    return drained
  }

  clear() {
    this.ring.length = 0
    this.writeIndex = 0
    this.count = 0
  }

  private popPhase(phase: string) {
    if (this.activeStack.at(-1) === phase) {
      this.activeStack.pop()
      return
    }
    const index = this.activeStack.lastIndexOf(phase)
    if (index >= 0) this.activeStack.splice(index, 1)
  }
}

export const hostSyncStallTracker = new SyncStallTracker()

export function measureSyncSpan<A>(
  phase: string,
  run: () => A,
  metrics?: SyncStallSpanMetrics | ((result: A) => SyncStallSpanMetrics | undefined),
) {
  return hostSyncStallTracker.measure(phase, run, metrics)
}

export function startSyncSpan(phase: string) {
  return hostSyncStallTracker.start(phase)
}

const LEADING_SQL_COMMENTS = /^(?:\s|--[^\n]*\n|\/\*[\s\S]*?\*\/)+/u
const SQL_VERB_PATTERN = /^([a-z]+)/iu
const SQL_IDENTIFIER_PATTERN = /^[a-z_][a-z0-9_]*$/u

const TABLE_TARGET_PATTERNS: Readonly<Record<string, RegExp>> = {
  select: /\bfrom\s+["`[]?([a-z_][a-z0-9_]*)["`\]]?/iu,
  insert: /\binto\s+["`[]?([a-z_][a-z0-9_]*)["`\]]?/iu,
  replace: /\binto\s+["`[]?([a-z_][a-z0-9_]*)["`\]]?/iu,
  update: /^update\s+(?:or\s+[a-z]+\s+)?["`[]?([a-z_][a-z0-9_]*)["`\]]?/iu,
  delete: /\bfrom\s+["`[]?([a-z_][a-z0-9_]*)["`\]]?/iu,
  pragma: /^pragma\s+(?:[a-z_][a-z0-9_]*\.)?["`[]?([a-z_][a-z0-9_]*)["`\]]?/iu,
}

const STANDALONE_SQL_VERBS = new Set([
  'begin',
  'commit',
  'rollback',
  'savepoint',
  'release',
  'vacuum',
  'create',
  'alter',
  'drop',
])

function safeSqlIdentifier(raw: string | undefined) {
  if (!raw || raw.length > MAX_SQL_IDENTIFIER_LENGTH) return undefined
  const lower = raw.toLowerCase()
  return SQL_IDENTIFIER_PATTERN.test(lower) ? lower : undefined
}

/**
 * Redacts a SQLite statement to a static `sqlite:<verb>:<table-or-op>` label. Never returns
 * literals, bound values, column expressions, or file paths.
 */
export function classifySqliteStatement(sqlText: string) {
  const cleaned = sqlText.replace(LEADING_SQL_COMMENTS, '')
  const verbMatch = SQL_VERB_PATTERN.exec(cleaned)
  const verb = verbMatch?.[1]?.toLowerCase()
  if (!verb) return 'sqlite:other'
  if (STANDALONE_SQL_VERBS.has(verb)) return `sqlite:${verb}`
  if (verb === 'with') {
    const target = safeSqlIdentifier(TABLE_TARGET_PATTERNS.select?.exec(cleaned)?.[1])
    return target ? `sqlite:with:${target}` : 'sqlite:with'
  }
  const targetPattern = TABLE_TARGET_PATTERNS[verb]
  if (!targetPattern) return 'sqlite:other'
  const target = safeSqlIdentifier(targetPattern.exec(cleaned)?.[1])
  return target ? `sqlite:${verb}:${target}` : `sqlite:${verb}`
}
