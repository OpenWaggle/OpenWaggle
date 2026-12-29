/**
 * Reduces what the window saw of one shown Inline visualization to the properties of its
 * `visualization.shown` event (ADR 0111). The report holds the fragment's own error messages and
 * URLs, and the source's summary holds library and package names: this module is the only place
 * that reads them, and everything it returns is a value from a published list, a catalog
 * identifier or a public package name. A message is matched against fixed patterns and dropped,
 * never copied, so none can reach an event.
 */
import type {
  InlineVisualizationFrameError,
  InlineVisualizationOutcomeReport,
} from '@shared/types/inline-visualization'
import { parseModelRef } from '@shared/types/llm'
import {
  USAGE_STATISTICS_CURRENT_VISUALIZE_SKILL_VERSION,
  USAGE_STATISTICS_VISUALIZATION_ERROR_TYPES,
  type UsageStatisticsValue,
} from '@shared/usage-statistics/contract'
import { usageStatisticsIdentifierOrCustom } from './usage-statistics-observations'
import type { VisualizationSourceSummary } from './usage-statistics-visualization-source'

type VisualizationErrorType = (typeof USAGE_STATISTICS_VISUALIZATION_ERROR_TYPES)[number]

const RESIZE_OBSERVER_LOOP = /ResizeObserver loop/iu
const CODEX_ONLY_API = /\b(?:codex|openai)\b/iu
const MODULE_IMPORT_FAILURE =
  /dynamically imported module|importing a module script failed|failed to resolve module specifier|cannot use import statement|unexpected token 'export'/iu
const SCRIPT_URL = /\.m?js(?:$|[?#])/iu
const UNDEFINED_GLOBAL = /\bis not defined\b/iu
const NULL_PROPERTY_READ =
  /cannot (?:read|set) propert(?:y|ies) of (?:null|undefined)|(?:null|undefined) is not an object|cannot destructure .* as it is (?:null|undefined)/iu
const NOT_A_FUNCTION = /is not a function|is not a constructor|is not iterable/iu

/** What one failure was. The text and URL are only matched here; nothing of them is returned. */
export function classifyVisualizationError(
  error: Pick<InlineVisualizationFrameError, 'kind' | 'errorType' | 'message' | 'url'>,
) {
  if (error.kind === 'request-refused') return 'refused-request'
  if (RESIZE_OBSERVER_LOOP.test(error.message)) return 'resize-observer-loop'
  if (CODEX_ONLY_API.test(error.message) && error.kind !== 'load-failed') return 'codex-only-api'
  if (error.kind === 'load-failed') {
    return SCRIPT_URL.test(error.url ?? '') ? 'failed-import' : 'failed-resource'
  }
  if (MODULE_IMPORT_FAILURE.test(error.message)) return 'failed-import'
  if (error.errorType === 'ReferenceError' || UNDEFINED_GLOBAL.test(error.message)) {
    return 'undefined-global'
  }
  if (NULL_PROPERTY_READ.test(error.message)) return 'null-property-read'
  if (NOT_A_FUNCTION.test(error.message)) return 'not-a-function'
  return 'other'
}

const BUILT_IN_ERROR_TYPES: ReadonlyMap<string, VisualizationErrorType> = new Map(
  USAGE_STATISTICS_VISUALIZATION_ERROR_TYPES.map((type) => [type, type]),
)

/** The error's built-in constructor name; any other name, such as a page's own class, is `other`. */
export function visualizationErrorType(errorType: string) {
  return BUILT_IN_ERROR_TYPES.get(errorType) ?? 'other'
}

function uniqueSorted<T extends string>(items: readonly T[]) {
  return [...new Set(items)].sort()
}

function outcomeOf(report: InlineVisualizationOutcomeReport) {
  if (report.unavailableReason !== undefined) return 'unavailable' as const
  if (report.endReason !== undefined) return 'ended' as const
  if (report.errors.length > 0) return 'errors' as const
  // A frame that never finished its first render and failed nothing was not shown (scrolled past).
  return report.ready ? ('ok' as const) : null
}

/** The provider and model a reply came from, as `run.finished` publishes them. */
function identityProperties(model: string | undefined) {
  const ref = model === undefined ? null : parseModelRef(model)
  return ref === null
    ? {}
    : {
        provider: usageStatisticsIdentifierOrCustom(ref.provider),
        model: usageStatisticsIdentifierOrCustom(ref.modelId),
      }
}

function nonEmpty<T extends string>(field: string, items: readonly T[]) {
  return items.length > 0 ? { [field]: items } : {}
}

/**
 * The `visualization.shown` properties of one visualization, or `null` when it was never shown
 * (no first render, no failure). `source` is `undefined` when the source was not read.
 */
export function visualizationShownProperties(input: {
  readonly report: InlineVisualizationOutcomeReport
  readonly source: VisualizationSourceSummary | undefined
}) {
  const { report, source } = input
  const outcome = outcomeOf(report)
  if (outcome === null) return null
  const properties: Record<string, UsageStatisticsValue> = {
    outcome,
    ...(report.endReason === undefined ? {} : { end_reason: report.endReason }),
    ...(report.unavailableReason === undefined
      ? {}
      : { unavailable_reason: report.unavailableReason }),
    ...nonEmpty('failure_kinds', uniqueSorted(report.errors.map((error) => error.kind))),
    ...nonEmpty('phases', uniqueSorted(report.errors.map((error) => error.phase))),
    ...nonEmpty(
      'error_types',
      uniqueSorted(report.errors.map((error) => visualizationErrorType(error.errorType))),
    ),
    ...nonEmpty('error_categories', uniqueSorted(report.errors.map(classifyVisualizationError))),
    ...nonEmpty('libraries', source?.libraries ?? []),
    ...nonEmpty('cdn_hosts', source?.cdnHosts ?? []),
    ...nonEmpty('packages', source?.packages ?? []),
    ...identityProperties(report.model),
    skill_version: USAGE_STATISTICS_CURRENT_VISUALIZE_SKILL_VERSION,
  }
  return properties
}
