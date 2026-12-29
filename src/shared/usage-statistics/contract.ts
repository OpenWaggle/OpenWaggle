/**
 * Wire contract for OpenWaggle Usage statistics (ADR 0044, 0045, 0046).
 *
 * This module is the single definition of every event and field the app may send and the
 * statistics endpoint may accept. The published field list is
 * docs/specs/usage-statistics-fields.md; a change here must change that document.
 *
 * It is deliberately dependency-free and uses no path aliases, because the Cloudflare Pages
 * Function under functions/ bundles it directly. The lists of `visualization.shown` live in
 * ./visualization-contract.ts, and this module re-exports them.
 */
import {
  VISUALIZATION_SHOWN_CONDITIONS,
  visualizationShownFields,
  visualizationShownOptionalFields,
} from './visualization-contract'

export * from './visualization-contract'

export const USAGE_STATISTICS_SCHEMA_VERSION = 1

/** Origin that serves the statistics endpoint, the error-report tunnel and the website. */
export const USAGE_STATISTICS_ORIGIN = 'https://openwaggle.ai'
export const USAGE_STATISTICS_EVENTS_PATH = '/api/v1/events'
export const USAGE_STATISTICS_ERROR_TUNNEL_PATH = '/api/v1/errors'
export const USAGE_STATISTICS_WEB_PATH = '/api/v1/web'
export const USAGE_STATISTICS_SNAPSHOT_PATH = '/api/v1/snapshot'

/**
 * Upper bound on events in one request; the app batches below it. One completed day is at most
 * 1 `install.active`, 1 `install.new`, 1 `install.onboarding`, 20 `app.opened`, 5
 * `update.installed`, 150 Run events and 100 `visualization.shown`: 278 events.
 */
export const USAGE_STATISTICS_MAX_EVENTS_PER_REQUEST = 300
/** Upper bound on one request body in bytes. */
export const USAGE_STATISTICS_MAX_REQUEST_BYTES = 262_144
/** Oldest day, relative to the endpoint's current UTC day, that it still accepts. */
export const USAGE_STATISTICS_MAX_EVENT_AGE_DAYS = 35

export const USAGE_STATISTICS_MAX_IDENTIFIER_LENGTH = 128
export const USAGE_STATISTICS_MAX_VERSION_LENGTH = 64
export const USAGE_STATISTICS_MAX_LIST_ITEMS = 32
const SECONDS_PER_WEEK = 604_800
const MAX_TOKEN_TOTAL = 1_000_000_000_000

export const USAGE_STATISTICS_BUILD_CHANNELS = ['stable', 'beta', 'rc', 'alpha'] as const
export const USAGE_STATISTICS_UPDATE_CHANNELS = ['stable', 'beta', 'alpha'] as const
export const USAGE_STATISTICS_OPERATING_SYSTEMS = ['darwin', 'win32', 'linux'] as const
export const USAGE_STATISTICS_ARCHITECTURES = ['x64', 'arm64'] as const
export const USAGE_STATISTICS_ENTRY_POINTS = ['app', 'cli', 'agent'] as const
export const USAGE_STATISTICS_INSTALL_AGES = [
  '0-7d',
  '8-30d',
  '31-90d',
  '91-365d',
  '>365d',
] as const
export const USAGE_STATISTICS_EXTENSION_BUCKETS = ['0', '1', '2-5', '>5'] as const
/**
 * How many Personal notes exist, or how many notes the agent saved in the last 30 days (#622
 * decision 18), as a range; never their text.
 */
export const USAGE_STATISTICS_MEMORY_COUNT_BUCKETS = ['0', '1-5', '6-20', '21-100', '>100'] as const
/** How many saves the person undid in the last 30 days (#622 decision 18), as a range. */
export const USAGE_STATISTICS_MEMORY_UNDONE_BUCKETS = ['0', '1', '2-5', '>5'] as const
/** The kind of Memory provider that stores notes: the built-in Comb, an extension or MCP. */
export const USAGE_STATISTICS_MEMORY_PROVIDERS = ['comb', 'extension', 'mcp'] as const
export const USAGE_STATISTICS_THINKING_LEVELS = [
  'off',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
] as const
export const USAGE_STATISTICS_ACCESS_MODES = ['ask-for-approval', 'yolo'] as const
export const USAGE_STATISTICS_RUN_RESULTS = ['completed', 'failed', 'interrupted'] as const
/**
 * Why a Run failed: OpenWaggle's error classification codes (`AgentErrorCode` in
 * src/shared/types/errors.ts), never message text. A unit test keeps this list equal to the
 * classifier's, and the app's mapping only compiles while every classifier code is listed.
 */
export const USAGE_STATISTICS_FAILURE_CODES = [
  'api-key-invalid',
  'session-expired',
  'insufficient-credits',
  'usage-limit-reached',
  'rate-limited',
  'provider-down',
  'model-not-found',
  'provider-unavailable',
  'connection-reset',
  'connection-corrupted',
  'session-not-found',
  'no-project',
  'persist-failed',
  'context-overflow',
  'runtime-package-manager-unavailable',
  'pi-session-file-deleted',
  'worktree-preparation-mismatch',
  'workspace-setup-blocked',
  'session-host-not-reached',
  'session-host-unanswered',
  'unknown',
] as const
export const USAGE_STATISTICS_COMPACTION_MECHANISMS = ['native', 'fallback'] as const
/**
 * Answers to the optional onboarding question "How did you hear about OpenWaggle?". Fixed
 * choices, no free text; "Prefer not to say" and skipping send no `heard_from` at all.
 */
export const USAGE_STATISTICS_HEARD_FROM = [
  'search',
  'social',
  'hacker_news',
  'reddit',
  'youtube',
  'friend',
  'github',
  'newsletter',
  'ai_assistant',
  'other',
] as const

export type UsageStatisticsHeardFrom = (typeof USAGE_STATISTICS_HEARD_FROM)[number]

/** The value the app sends for any identifier outside a public catalog. */
export const USAGE_STATISTICS_CUSTOM_IDENTIFIER = 'custom'

/** Daily feature flags, reported as booleans with `install.active`. */
export const USAGE_STATISTICS_FEATURE_FLAGS = [
  'worker_session',
  'waggle',
  'worktree',
  'terminal',
  'browser_preview',
  'browser_agent_driven',
  'project_action',
  'inline_visualization',
  'attachment',
  'voice',
  'fork_or_handoff',
  /** The Browse tab of Settings > Extensions was shown (decision Q46). */
  'extensions_browsed',
] as const

export type UsageStatisticsFeatureFlag = (typeof USAGE_STATISTICS_FEATURE_FLAGS)[number]

export type UsageStatisticsFieldSpec =
  | { readonly kind: 'boolean' }
  | { readonly kind: 'enum'; readonly values: readonly string[] }
  | { readonly kind: 'enum-list'; readonly values: readonly string[] }
  | { readonly kind: 'identifier' }
  | { readonly kind: 'identifier-list' }
  /** Public package names with an optional exact version: `d3@7.9.0`, `chart.js`, `scope/name@1.2`. */
  | { readonly kind: 'package-list' }
  | { readonly kind: 'integer'; readonly min: number; readonly max: number }
  | { readonly kind: 'version' }

const BOOLEAN = { kind: 'boolean' } as const satisfies UsageStatisticsFieldSpec
const IDENTIFIER = { kind: 'identifier' } as const satisfies UsageStatisticsFieldSpec
const IDENTIFIER_LIST = { kind: 'identifier-list' } as const satisfies UsageStatisticsFieldSpec
const VERSION = { kind: 'version' } as const satisfies UsageStatisticsFieldSpec

function enumField(values: readonly string[]) {
  return { kind: 'enum', values } satisfies UsageStatisticsFieldSpec
}

function featureFlagFields() {
  const fields: Record<string, UsageStatisticsFieldSpec> = {}
  for (const flag of USAGE_STATISTICS_FEATURE_FLAGS) fields[flag] = BOOLEAN
  return fields
}

/** Fields every request carries once, in its `context`. */
export const USAGE_STATISTICS_CONTEXT_FIELDS = {
  version: VERSION,
  build_channel: enumField(USAGE_STATISTICS_BUILD_CHANNELS),
  update_channel: enumField(USAGE_STATISTICS_UPDATE_CHANNELS),
  os: enumField(USAGE_STATISTICS_OPERATING_SYSTEMS),
  arch: enumField(USAGE_STATISTICS_ARCHITECTURES),
} as const satisfies Record<string, UsageStatisticsFieldSpec>

/**
 * Memory's daily fields on `install.active` (#622 decision 18): whether notes are on in Chats and
 * in projects, how many Personal notes exist, how many notes were saved and how many of those saves
 * were undone in the last 30 days (their share is decision 18's signal), and the provider kind.
 * Numbers and on/off states only; never note text, titles or search words.
 */
const MEMORY_FIELDS = {
  memory_chats: BOOLEAN,
  memory_projects: BOOLEAN,
  memory_notes: enumField(USAGE_STATISTICS_MEMORY_COUNT_BUCKETS),
  memory_saves: enumField(USAGE_STATISTICS_MEMORY_COUNT_BUCKETS),
  memory_saves_undone: enumField(USAGE_STATISTICS_MEMORY_UNDONE_BUCKETS),
  memory_provider: enumField(USAGE_STATISTICS_MEMORY_PROVIDERS),
} as const satisfies Record<string, UsageStatisticsFieldSpec>

/**
 * `install.active`'s fields. Its spreads are built in a function called with a pure annotation,
 * because a bundler keeps a spread at the top level of a module even when nothing reads it: the
 * preload, which imports this module only through `error-report-constants.ts`, would otherwise
 * carry every list it spreads.
 */
function installActiveFields() {
  return {
    first_this_week: BOOLEAN,
    first_this_month: BOOLEAN,
    install_age: enumField(USAGE_STATISTICS_INSTALL_AGES),
    entry_points: { kind: 'enum-list', values: USAGE_STATISTICS_ENTRY_POINTS },
    ...featureFlagFields(),
    mcp_servers: IDENTIFIER_LIST,
    skills: IDENTIFIER_LIST,
    extensions_enabled: enumField(USAGE_STATISTICS_EXTENSION_BUCKETS),
    ...MEMORY_FIELDS,
  } as const satisfies Record<string, UsageStatisticsFieldSpec>
}

/**
 * Every event name and the only properties it may carry. Every listed property is required,
 * except those in {@link USAGE_STATISTICS_OPTIONAL_EVENT_FIELDS}: the feature fields of
 * `install.active`, sent only when true or non-empty, its Memory fields, the onboarding answer,
 * and a failed Run's `failure_code`.
 */
export const USAGE_STATISTICS_EVENT_FIELDS = {
  'install.active': /* @__PURE__ */ installActiveFields(),
  'install.new': {},
  'install.onboarding': {
    provider_within_first_day: BOOLEAN,
    run_within_first_day: BOOLEAN,
    project_within_first_day: BOOLEAN,
    heard_from: enumField(USAGE_STATISTICS_HEARD_FROM),
  },
  'app.opened': {},
  'update.installed': { previous_version: VERSION },
  'run.finished': {
    entry_point: enumField(USAGE_STATISTICS_ENTRY_POINTS),
    provider: IDENTIFIER,
    model: IDENTIFIER,
    thinking_level: enumField(USAGE_STATISTICS_THINKING_LEVELS),
    access_mode: enumField(USAGE_STATISTICS_ACCESS_MODES),
    waggle: BOOLEAN,
    result: enumField(USAGE_STATISTICS_RUN_RESULTS),
    failure_code: enumField(USAGE_STATISTICS_FAILURE_CODES),
    duration_s: { kind: 'integer', min: 0, max: SECONDS_PER_WEEK },
    input_tokens: { kind: 'integer', min: 0, max: MAX_TOKEN_TOTAL },
    output_tokens: { kind: 'integer', min: 0, max: MAX_TOKEN_TOTAL },
  },
  'run.compacted': { mechanism: enumField(USAGE_STATISTICS_COMPACTION_MECHANISMS) },
  'visualization.shown': /* @__PURE__ */ visualizationShownFields(),
} as const satisfies Record<string, Record<string, UsageStatisticsFieldSpec>>

export type UsageStatisticsEventName = keyof typeof USAGE_STATISTICS_EVENT_FIELDS

/** `install.active`'s optional fields, built in a function for the reason given at {@link installActiveFields}. */
function installActiveOptionalFields() {
  return new Set([
    ...USAGE_STATISTICS_FEATURE_FLAGS,
    'mcp_servers',
    'skills',
    ...Object.keys(MEMORY_FIELDS),
  ])
}

/**
 * Fields an event may leave out: `install.active` feature flags and catalog lists, its Memory
 * fields, absent from builds before Memory, on a day no Run read the Memory settings, and (for
 * the counts) when they could not be read, the `install.onboarding` answer, absent when the
 * question was skipped or declined, `run.finished` `failure_code`, absent unless the Run
 * failed and from builds before it existed, and all of `visualization.shown` but its outcome and
 * skill version: a list is sent only when it has items, the reasons only for their outcome, and
 * the model only when the reply that showed the visualization is known.
 */
export const USAGE_STATISTICS_OPTIONAL_EVENT_FIELDS: Readonly<
  Partial<Record<UsageStatisticsEventName, ReadonlySet<string>>>
> = {
  'install.active': /* @__PURE__ */ installActiveOptionalFields(),
  'install.onboarding': new Set(['heard_from']),
  'run.finished': new Set(['failure_code']),
  'visualization.shown': /* @__PURE__ */ visualizationShownOptionalFields(),
}

/** A field allowed only when another field of the same event has one value. */
export interface UsageStatisticsFieldCondition {
  readonly field: string
  readonly value: string
}

/**
 * `failure_code` describes a failed Run only; `end_reason` an ended frame, `unavailable_reason`
 * an unavailable source.
 */
export const USAGE_STATISTICS_CONDITIONAL_EVENT_FIELDS: Readonly<
  Partial<Record<UsageStatisticsEventName, Readonly<Record<string, UsageStatisticsFieldCondition>>>>
> = {
  'run.finished': { failure_code: { field: 'result', value: 'failed' } },
  'visualization.shown': VISUALIZATION_SHOWN_CONDITIONS,
}

export type UsageStatisticsValue = boolean | number | string | readonly string[]

export interface UsageStatisticsEvent {
  readonly name: UsageStatisticsEventName
  /** UTC day the event describes, `YYYY-MM-DD`. There is never a time of day. */
  readonly day: string
  readonly properties: Readonly<Record<string, UsageStatisticsValue>>
}

export interface UsageStatisticsContext {
  readonly version: string
  readonly build_channel: (typeof USAGE_STATISTICS_BUILD_CHANNELS)[number]
  readonly update_channel: (typeof USAGE_STATISTICS_UPDATE_CHANNELS)[number]
  readonly os: (typeof USAGE_STATISTICS_OPERATING_SYSTEMS)[number]
  readonly arch: (typeof USAGE_STATISTICS_ARCHITECTURES)[number]
}

/** The JSON body the app POSTs to {@link USAGE_STATISTICS_EVENTS_PATH}. */
export interface UsageStatisticsRequest {
  readonly schema: typeof USAGE_STATISTICS_SCHEMA_VERSION
  readonly context: UsageStatisticsContext
  readonly events: readonly UsageStatisticsEvent[]
}
