import { Schema } from '@shared/schema'
import {
  USAGE_COST_LAYOUTS,
  USAGE_COST_ORIGIN_FILTERS,
  USAGE_COST_RANGE_PRESETS,
  USAGE_COST_SESSION_ORIGINS,
} from '@shared/types/usage-cost'

/** The single source of the Usage & Cost view types in `@shared/types/usage-cost`. */

export const usageCostRangePresetSchema = Schema.Literals(USAGE_COST_RANGE_PRESETS)
export const usageCostOriginFilterSchema = Schema.Literals(USAGE_COST_ORIGIN_FILTERS)
/** Which Pi client started a session (ADR 0052: recognized from OpenWaggle's own session entries, never inferred). */
export const usageCostSessionOriginSchema = Schema.Literals(USAGE_COST_SESSION_ORIGINS)

export const usageCostQuerySchema = Schema.Struct({
  preset: usageCostRangePresetSchema,
  origin: usageCostOriginFilterSchema,
})

export const usageCostSessionQuerySchema = Schema.Struct({
  ...usageCostQuerySchema.fields,
  /** Local-timezone day bucket, `YYYY-MM-DD`, from a drill-down selection. */
  day: Schema.optionalKey(Schema.String),
  provider: Schema.optionalKey(Schema.String),
  modelId: Schema.optionalKey(Schema.String),
  /** Resolved project path group key; `null` selects sessions recorded without a working directory. */
  projectPath: Schema.optionalKey(Schema.NullOr(Schema.String)),
})

export const usageCostTokensSchema = Schema.Struct({
  input: Schema.Number,
  output: Schema.Number,
  cacheRead: Schema.Number,
  cacheWrite: Schema.Number,
  total: Schema.Number,
})

/**
 * Cost aggregates for a bucket. `recordedCostUsd` and `estimatedCostUsd` are
 * disjoint sums by Cost tier; `unpricedTokens` counts tokens in records that
 * have neither. Total cost is `recordedCostUsd + estimatedCostUsd`.
 */
const usageCostBucketFields = {
  tokens: usageCostTokensSchema,
  recordedCostUsd: Schema.Number,
  estimatedCostUsd: Schema.Number,
  unpricedTokens: Schema.Number,
}

export const usageCostBucketSchema = Schema.Struct(usageCostBucketFields)

export const usageCostDaySchema = Schema.Struct({
  ...usageCostBucketFields,
  /** Local-timezone day, `YYYY-MM-DD`. */
  day: Schema.String,
})

export const usageCostModelRowSchema = Schema.Struct({
  ...usageCostBucketFields,
  provider: Schema.String,
  modelId: Schema.String,
})

export const usageCostProjectRowSchema = Schema.Struct({
  ...usageCostBucketFields,
  /** Owning project path a worktree or subdirectory resolved to, else the raw cwd, or `null`. Drill-down key. */
  projectPath: Schema.NullOr(Schema.String),
  /** Display label: project display name, project leaf name, 'Temporary directory', or 'Unknown location'. */
  label: Schema.String,
  /** Home-abbreviated display path (`~/…`), or `null` when there is no path to show. Never a raw absolute path. */
  detail: Schema.NullOr(Schema.String),
})

export const usageCostSessionRowSchema = Schema.Struct({
  ...usageCostBucketFields,
  sessionId: Schema.NullOr(Schema.String),
  /** The Pi session's latest `/name`, else its first prompt, shortened; `null` when it has neither. */
  title: Schema.NullOr(Schema.String),
  /** Absolute session file path; the drill-down key. */
  file: Schema.String,
  /** Display label of the session's owning project, or `null`. */
  projectLabel: Schema.NullOr(Schema.String),
  /** Home-abbreviated display path for the session cwd (`~/…`), or `null`. Never a raw absolute path. */
  displayCwd: Schema.NullOr(Schema.String),
  origin: usageCostSessionOriginSchema,
  startedAtMs: Schema.NullOr(Schema.Number),
  lastActivityMs: Schema.NullOr(Schema.Number),
})

export const usageCostViewSchema = Schema.Struct({
  query: usageCostQuerySchema,
  generatedAtMs: Schema.Number,
  rangeStartMs: Schema.NullOr(Schema.Number),
  rangeEndMs: Schema.Number,
  totals: usageCostBucketSchema,
  /** `unpricedTokens / tokens.total`, 0 when nothing was scanned. */
  unpricedShare: Schema.Number,
  days: Schema.Array(usageCostDaySchema),
  models: Schema.Array(usageCostModelRowSchema),
  projects: Schema.Array(usageCostProjectRowSchema),
  sessionCount: Schema.Number,
  scannedFiles: Schema.Number,
  scannedFilesCached: Schema.Number,
  scanDurationMs: Schema.Number,
})

export const usageCostSessionsResultSchema = Schema.Struct({
  query: usageCostSessionQuerySchema,
  sessions: Schema.Array(usageCostSessionRowSchema),
  generatedAtMs: Schema.Number,
})

export const usageCostLayoutSchema = Schema.Literals(USAGE_COST_LAYOUTS)

export const usageCostLayoutQuerySchema = Schema.Struct({
  ...usageCostQuerySchema.fields,
  layout: usageCostLayoutSchema,
})

/** A project's identity in a layout: the drill-down key and how the page names it. */
const usageCostProjectIdentityFields = {
  /** Owning project key (the project path, else the raw cwd), or `null` for no working directory. */
  projectPath: Schema.NullOr(Schema.String),
  /** Display label, as `usageCostProjectRowSchema.label`. */
  projectLabel: Schema.String,
}

/** One project's spend on one local day; days without usage are left out. */
export const usageCostLayoutProjectDaySchema = usageCostDaySchema

export const usageCostLayoutProjectSchema = Schema.Struct({
  ...usageCostBucketFields,
  ...usageCostProjectIdentityFields,
  /** Home-abbreviated display path (`~/…`), or `null`. Never a raw absolute path. */
  detail: Schema.NullOr(Schema.String),
  /** Sessions with usage in the range. */
  sessionCount: Schema.Number,
  /** Distinct worktree folders (outside the project folder) whose sessions count toward it. */
  worktreeCount: Schema.Number,
  days: Schema.Array(usageCostLayoutProjectDaySchema),
})

export const usageCostLayoutModelSchema = Schema.Struct({
  ...usageCostBucketFields,
  /** Stable row identity: Pi's model name, or `provider/modelId` for a model Pi does not know. */
  key: Schema.String,
  /** Pi's model name without a region suffix ("Claude Opus 5.5"), else the model id. */
  name: Schema.String,
  /** Every provider and model id the row adds up, most spend first. */
  variants: Schema.Array(Schema.Struct({ provider: Schema.String, modelId: Schema.String })),
  /** The model's spend split by owning project, for the project filter and the grid. */
  projects: Schema.Array(
    Schema.Struct({ ...usageCostBucketFields, ...usageCostProjectIdentityFields }),
  ),
})

/** A Queen and its Workers, counted together. Only Hives with at least one Worker. */
export const usageCostLayoutHiveSchema = Schema.Struct({
  ...usageCostBucketFields,
  ...usageCostProjectIdentityFields,
  /** The Queen's OpenWaggle Session id. */
  rootSessionId: Schema.String,
  /** The Queen's OpenWaggle title, else its Pi title, or `null`. */
  title: Schema.NullOr(Schema.String),
  /** Workers with usage in the range. */
  workerCount: Schema.Number,
})

export const usageCostLayoutSessionSchema = Schema.Struct({
  ...usageCostBucketFields,
  ...usageCostProjectIdentityFields,
  /** OpenWaggle Session id when OpenWaggle knows the file, else the Pi session id, or `null`. */
  sessionId: Schema.NullOr(Schema.String),
  /** OpenWaggle title when known, else the Pi title, or `null`. */
  title: Schema.NullOr(Schema.String),
  /** Absolute session file path; a stable row key, never displayed. */
  file: Schema.String,
  /** The managed worktree's branch, or `null` when the session ran in a checkout. */
  worktreeBranch: Schema.NullOr(Schema.String),
  origin: usageCostSessionOriginSchema,
  lastActivityMs: Schema.NullOr(Schema.Number),
})

const usageCostLayoutCommonFields = {
  query: usageCostLayoutQuerySchema,
  generatedAtMs: Schema.Number,
  /** Start of the range's first local day, or `null` for All time. */
  rangeStartMs: Schema.NullOr(Schema.Number),
  rangeEndMs: Schema.Number,
  scannedFiles: Schema.Number,
  scannedFilesCached: Schema.Number,
  scanDurationMs: Schema.Number,
}

export const usageCostLayoutResultSchema = Schema.Union([
  Schema.Struct({
    ...usageCostLayoutCommonFields,
    layout: Schema.Literal('projects'),
    /** Every local day of the range, ascending; All time starts on the first day with usage. */
    days: Schema.Array(Schema.String),
    projects: Schema.Array(usageCostLayoutProjectSchema),
  }),
  Schema.Struct({
    ...usageCostLayoutCommonFields,
    layout: Schema.Literal('models'),
    models: Schema.Array(usageCostLayoutModelSchema),
  }),
  Schema.Struct({
    ...usageCostLayoutCommonFields,
    layout: Schema.Literal('hives'),
    hives: Schema.Array(usageCostLayoutHiveSchema),
    /** The most expensive sessions: the top ones overall and the top ones of every project. */
    sessions: Schema.Array(usageCostLayoutSessionSchema),
  }),
])
