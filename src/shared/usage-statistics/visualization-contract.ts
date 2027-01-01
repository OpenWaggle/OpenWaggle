/**
 * The published lists and fields of the `visualization.shown` event (ADR 0111), kept beside
 * ./contract.ts, which wires them into the event catalog: the single definition is still that
 * catalog, and docs/specs/usage-statistics-fields.md must change with either. Dependency-free and
 * alias-free like it, because the statistics endpoint bundles both.
 */
import type { UsageStatisticsFieldSpec } from './contract'

/**
 * What one shown Inline visualization went through (ADR 0111): `ok` (ready, nothing failed),
 * `errors` (it kept running and reported failures), `ended` (the host ended or marked its frame
 * unresponsive) or `unavailable` (its source could not be read).
 */
export const USAGE_STATISTICS_VISUALIZATION_OUTCOMES = [
  'ok',
  'errors',
  'ended',
  'unavailable',
] as const
/** Why the host ended a frame: `InlineVisualizationFrameEndReason` (src/shared/types). */
export const USAGE_STATISTICS_VISUALIZATION_END_REASONS = [
  'navigated',
  'protocol-lost',
  'unresponsive',
] as const
/** Why a source could not be read: `InlineVisualizationReadResult`'s reasons (src/shared/types). */
export const USAGE_STATISTICS_VISUALIZATION_UNAVAILABLE_REASONS = [
  'invalid-path',
  'missing',
  'too-large',
  'read-failed',
  'session-missing',
] as const
/** `InlineVisualizationFrameError['kind']`: how a frame failed without ending. */
export const USAGE_STATISTICS_VISUALIZATION_FAILURE_KINDS = [
  'script-error',
  'unhandled-rejection',
  'load-failed',
  'request-refused',
] as const
/**
 * `InlineVisualizationFrameError['phase']`: `load` until the frame sees its first trusted pointer,
 * key or touch event, `interaction` after it. A script that fails later on its own timer is still
 * `load` until the person has used the page.
 */
export const USAGE_STATISTICS_VISUALIZATION_PHASES = ['load', 'interaction'] as const
/** The built-in error constructors a failure may name; any other name is `other`. */
export const USAGE_STATISTICS_VISUALIZATION_ERROR_TYPES = [
  'Error',
  'EvalError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'TypeError',
  'URIError',
  'AggregateError',
  'DOMException',
  'other',
] as const
/**
 * What a failure was, decided on the machine from the error's text, which never leaves it: a
 * name that was not defined, a property read on `null`, a value that was not a function, a
 * request the host refused, a module that failed
 * to import, another resource that failed to load, an API only Codex provides, or anything else.
 */
export const USAGE_STATISTICS_VISUALIZATION_ERROR_CATEGORIES = [
  'undefined-global',
  'null-property-read',
  'not-a-function',
  'refused-request',
  'failed-import',
  'failed-resource',
  'codex-only-api',
  'other',
] as const
/**
 * Versions of the visualize skill (src/main/adapters/pi/visualize-skill/SKILL.md.raw), newest
 * last. A change to the skill adds the next number here: a unit test fails until it does, and
 * the endpoint refuses a version it does not list, so deploy the endpoint before the app.
 */
export const USAGE_STATISTICS_VISUALIZE_SKILL_VERSIONS = ['1', '2', '3'] as const
/** The visualize skill this build installs for the agent: the last of the list (a unit test checks). */
export const USAGE_STATISTICS_CURRENT_VISUALIZE_SKILL_VERSION =
  '3' satisfies (typeof USAGE_STATISTICS_VISUALIZE_SKILL_VERSIONS)[number]
/**
 * Libraries a visualization used, by the global each defines (`L` is Leaflet), found in its
 * source on the machine. A script from anywhere else is `other`.
 */
export const USAGE_STATISTICS_VISUALIZATION_LIBRARIES = [
  'd3',
  'Chart',
  'Plotly',
  'mermaid',
  'Sortable',
  'L',
  'maplibregl',
  'THREE',
  'lucide',
  'echarts',
  'Highcharts',
  'vegaEmbed',
  'anime',
  'gsap',
  'p5',
  'katex',
  'marked',
  'hljs',
  'Papa',
  'jQuery',
  'React',
  'Vue',
  'Alpine',
  'Matter',
  'Konva',
  'math',
  'dayjs',
  'moment',
  'Prism',
  'other',
] as const
/**
 * CDN package names (lowercase, as the CDN lists them) of the libraries above, as found in a CDN
 * path on the machine. A package that is not on this list is `other`, and no version is kept: the
 * name alone says which library, and a free `name@version` could carry any text a page chose.
 */
export const USAGE_STATISTICS_VISUALIZATION_PACKAGES = [
  'alpinejs',
  'animejs',
  'chart.js',
  'd3',
  'dayjs',
  'echarts',
  'gsap',
  'highcharts',
  'highlight.js',
  'jquery',
  'katex',
  'konva',
  'leaflet',
  'lucide',
  'lucide-static',
  'maplibre-gl',
  'marked',
  'matter-js',
  'mathjs',
  'mermaid',
  'moment',
  'p5',
  'p5.js',
  'papaparse',
  'plotly.js',
  'plotly.js-dist',
  'plotly.js-dist-min',
  'prismjs',
  'react',
  'sortable',
  'sortablejs',
  'three',
  'three.js',
  'vega-embed',
  'vue',
  'other',
] as const
/** CDN and font hosts a visualization loaded from; any other host is `other`. */
export const USAGE_STATISTICS_VISUALIZATION_CDN_HOSTS = [
  'cdn.jsdelivr.net',
  'fastly.jsdelivr.net',
  'unpkg.com',
  'esm.sh',
  'esm.run',
  'cdnjs.cloudflare.com',
  'cdn.skypack.dev',
  'ga.jspm.io',
  'cdn.plot.ly',
  'd3js.org',
  'code.jquery.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'other',
] as const

const IDENTIFIER = { kind: 'identifier' } as const satisfies UsageStatisticsFieldSpec

function enumField(values: readonly string[]) {
  return { kind: 'enum', values } satisfies UsageStatisticsFieldSpec
}

function enumListField(values: readonly string[]) {
  return { kind: 'enum-list', values } satisfies UsageStatisticsFieldSpec
}

/**
 * `visualization.shown`'s fields: the outcome and a structured summary of what failed, what the
 * visualization loaded and which model and skill version made it. Names from fixed lists, never
 * an error message, source, path, URL beyond a host name, Session id or stack frame. Built in a
 * function with a pure annotation, because a bundler keeps a spread or call at the top level of a
 * module even when nothing reads it.
 */
export function visualizationShownFields() {
  return {
    outcome: enumField(USAGE_STATISTICS_VISUALIZATION_OUTCOMES),
    end_reason: enumField(USAGE_STATISTICS_VISUALIZATION_END_REASONS),
    unavailable_reason: enumField(USAGE_STATISTICS_VISUALIZATION_UNAVAILABLE_REASONS),
    failure_kinds: enumListField(USAGE_STATISTICS_VISUALIZATION_FAILURE_KINDS),
    phases: enumListField(USAGE_STATISTICS_VISUALIZATION_PHASES),
    error_types: enumListField(USAGE_STATISTICS_VISUALIZATION_ERROR_TYPES),
    error_categories: enumListField(USAGE_STATISTICS_VISUALIZATION_ERROR_CATEGORIES),
    libraries: enumListField(USAGE_STATISTICS_VISUALIZATION_LIBRARIES),
    cdn_hosts: enumListField(USAGE_STATISTICS_VISUALIZATION_CDN_HOSTS),
    packages: enumListField(USAGE_STATISTICS_VISUALIZATION_PACKAGES),
    provider: IDENTIFIER,
    model: IDENTIFIER,
    skill_version: enumField(USAGE_STATISTICS_VISUALIZE_SKILL_VERSIONS),
  } as const satisfies Record<string, UsageStatisticsFieldSpec>
}

/** Every `visualization.shown` field but `outcome` and `skill_version`, built as above. */
export function visualizationShownOptionalFields() {
  return new Set(
    Object.keys(visualizationShownFields()).filter(
      (field) => field !== 'outcome' && field !== 'skill_version',
    ),
  )
}

/** `end_reason` describes an ended frame only, `unavailable_reason` an unavailable source. */
export const VISUALIZATION_SHOWN_CONDITIONS = {
  end_reason: { field: 'outcome', value: 'ended' },
  unavailable_reason: { field: 'outcome', value: 'unavailable' },
} as const
