/**
 * Decoders for the two local Usage statistics files. A file that fails to decode is not repaired
 * field by field: its owner logs the reason and starts again (see usage-statistics-json-file.ts).
 * Every day, whether a key or a value, must be a real `YYYY-MM-DD` UTC day.
 */
import { decodeUnknownOrThrow, Schema } from '@shared/schema'
import {
  USAGE_STATISTICS_ACCESS_MODES,
  USAGE_STATISTICS_COMPACTION_MECHANISMS,
  USAGE_STATISTICS_ENTRY_POINTS,
  USAGE_STATISTICS_FAILURE_CODES,
  USAGE_STATISTICS_FEATURE_FLAGS,
  USAGE_STATISTICS_MEMORY_PROVIDERS,
  USAGE_STATISTICS_RUN_RESULTS,
  USAGE_STATISTICS_THINKING_LEVELS,
} from '@shared/usage-statistics/contract'
import {
  USAGE_STATISTICS_HEARD_FROM_ANSWERS,
  type UsageStatisticsHeardFromAnswer,
} from '@shared/usage-statistics/heard-from'
import { usageStatisticsEpochDay } from '@shared/usage-statistics/validation'
import { USAGE_STATISTICS_STATE_SCHEMA_VERSION } from '../domain/usage-statistics/usage-statistics-host-state'
import type { UsageStatisticsDay } from '../domain/usage-statistics/usage-statistics-observations'

const daySchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter(
      (value) => usageStatisticsEpochDay(value) !== undefined || 'expected a YYYY-MM-DD day',
    ),
  ),
)

const runFinishedPropertiesSchema = Schema.Struct({
  entry_point: Schema.Literals(USAGE_STATISTICS_ENTRY_POINTS),
  provider: Schema.String,
  model: Schema.String,
  thinking_level: Schema.Literals(USAGE_STATISTICS_THINKING_LEVELS),
  access_mode: Schema.Literals(USAGE_STATISTICS_ACCESS_MODES),
  waggle: Schema.Boolean,
  result: Schema.Literals(USAGE_STATISTICS_RUN_RESULTS),
  failure_code: Schema.optionalKey(Schema.Literals(USAGE_STATISTICS_FAILURE_CODES)),
  duration_s: Schema.Number,
  input_tokens: Schema.Number,
  output_tokens: Schema.Number,
})

const queuedEventSchema = Schema.Union([
  Schema.Struct({ name: Schema.Literal('run.finished'), properties: runFinishedPropertiesSchema }),
  Schema.Struct({
    name: Schema.Literal('run.compacted'),
    properties: Schema.Struct({
      mechanism: Schema.Literals(USAGE_STATISTICS_COMPACTION_MECHANISMS),
    }),
  }),
])

/** A `visualization.shown` event's properties; the reporter checks them against the contract. */
const visualizationShownSchema = Schema.Record(
  Schema.String,
  Schema.Union([Schema.Boolean, Schema.Number, Schema.String, Schema.Array(Schema.String)]),
)

const memoryStateSchema = Schema.Struct({
  notesInChats: Schema.Boolean,
  personalNotesInProjects: Schema.Boolean,
  provider: Schema.Literals(USAGE_STATISTICS_MEMORY_PROVIDERS),
  notes: Schema.optionalKey(Schema.Number),
  saves: Schema.optionalKey(Schema.Number),
  savesUndone: Schema.optionalKey(Schema.Number),
})

const dayObservationsSchema = Schema.Struct({
  ranRun: Schema.Boolean,
  entryPoints: Schema.Array(Schema.Literals(USAGE_STATISTICS_ENTRY_POINTS)),
  features: Schema.Array(Schema.Literals(USAGE_STATISTICS_FEATURE_FLAGS)),
  mcpServers: Schema.Array(Schema.String),
  skills: Schema.Array(Schema.String),
  extensionsEnabled: Schema.NullOr(Schema.Number),
  appOpened: Schema.Number,
  updates: Schema.Array(Schema.String),
  events: Schema.Array(queuedEventSchema),
  /** Absent from files written before Inline visualization measurement (ADR 0111). */
  visualizations: Schema.optionalKey(Schema.Array(visualizationShownSchema)),
  providerConnected: Schema.Boolean,
  projectOpened: Schema.Boolean,
  /** Absent from files written before Memory (#622), and on a day no Run recorded it. */
  memory: Schema.optionalKey(memoryStateSchema),
})

const daysSchema = Schema.Record(daySchema, dayObservationsSchema)

const hostStateSchema = Schema.Struct({
  schemaVersion: Schema.Literal(USAGE_STATISTICS_STATE_SCHEMA_VERSION),
  install: Schema.Struct({
    firstSeenDay: Schema.NullOr(daySchema),
    evidenceChecked: Schema.Boolean,
    evidenceFailures: Schema.Number,
    newReported: Schema.Boolean,
    onboardingReported: Schema.Boolean,
    lastActiveDay: Schema.NullOr(daySchema),
    lastLaunchedVersion: Schema.NullOr(Schema.String),
  }),
  reporting: Schema.Struct({
    closedThroughDay: Schema.NullOr(daySchema),
    closedDays: Schema.Array(daySchema),
    inFlightDay: Schema.NullOr(daySchema),
  }),
  days: daysSchema,
})

const guiSpoolSchema = Schema.Struct({
  schemaVersion: Schema.Literal(USAGE_STATISTICS_STATE_SCHEMA_VERSION),
  days: daysSchema,
})

/** Observations the GUI main process recorded; only it writes this file. */
export interface UsageStatisticsGuiSpool {
  readonly schemaVersion: typeof USAGE_STATISTICS_STATE_SCHEMA_VERSION
  readonly days: Readonly<Record<string, UsageStatisticsDay>>
}

const guiHeardFromSchema = Schema.Struct({
  schemaVersion: Schema.Literal(USAGE_STATISTICS_STATE_SCHEMA_VERSION),
  heardFrom: Schema.optionalKey(Schema.Literals(USAGE_STATISTICS_HEARD_FROM_ANSWERS)),
})

/**
 * The answer to the onboarding question, kept for the whole Install rather than a day: the
 * Session Host sends it with `install.onboarding`, whichever day that reports. It has a file of
 * its own, which only the GUI writes, so an older build that does not know it still reads
 * `gui-observations.json`.
 */
export interface UsageStatisticsGuiHeardFrom {
  readonly schemaVersion: typeof USAGE_STATISTICS_STATE_SCHEMA_VERSION
  readonly heardFrom?: UsageStatisticsHeardFromAnswer
}

export const EMPTY_USAGE_STATISTICS_GUI_HEARD_FROM: UsageStatisticsGuiHeardFrom = {
  schemaVersion: USAGE_STATISTICS_STATE_SCHEMA_VERSION,
}

export const EMPTY_USAGE_STATISTICS_GUI_SPOOL: UsageStatisticsGuiSpool = {
  schemaVersion: USAGE_STATISTICS_STATE_SCHEMA_VERSION,
  days: {},
}

export function decodeUsageStatisticsHostState(value: unknown) {
  return decodeUnknownOrThrow(hostStateSchema, value)
}

export function decodeUsageStatisticsGuiSpool(value: unknown) {
  return decodeUnknownOrThrow(guiSpoolSchema, value)
}

export function decodeUsageStatisticsGuiHeardFrom(value: unknown) {
  return decodeUnknownOrThrow(guiHeardFromSchema, value)
}
