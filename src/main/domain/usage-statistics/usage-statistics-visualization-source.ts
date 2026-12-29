/**
 * What a visualization's own source says about it, reduced to published values (ADR 0111): which
 * known libraries it uses, which CDN hosts it loads from, and which public packages and exact
 * versions it names in CDN URLs. The source is read here, in the window's main process, when the
 * visualization protocol serves it, and never leaves it: only these fixed names do. A library, a
 * host or a package that is not on a published list is `other` or left out, so a page cannot name
 * anything private through them.
 */
import {
  USAGE_STATISTICS_MAX_LIST_ITEMS,
  USAGE_STATISTICS_VISUALIZATION_CDN_HOSTS,
  type USAGE_STATISTICS_VISUALIZATION_LIBRARIES,
} from '@shared/usage-statistics/contract'
import { usageStatisticsFieldError } from '@shared/usage-statistics/validation'

type VisualizationLibrary = (typeof USAGE_STATISTICS_VISUALIZATION_LIBRARIES)[number]
type VisualizationCdnHost = (typeof USAGE_STATISTICS_VISUALIZATION_CDN_HOSTS)[number]

export interface VisualizationSourceSummary {
  readonly libraries: readonly VisualizationLibrary[]
  readonly cdnHosts: readonly VisualizationCdnHost[]
  /** `name` or `name@version`, as `package-list` fields accept them. */
  readonly packages: readonly string[]
}

const OTHER = 'other'
/** A source is read up to this many characters; the 5 MiB the Host allows is far beyond a page. */
const MAX_SCANNED_CHARACTERS = 1_048_576
const SCOPED_PACKAGE_SEGMENTS = 2
/** cdnjs: `/ajax/libs/<name>/<version>/...`, so the package starts at the third segment. */
const CDNJS_PACKAGE_SEGMENT = 2
const PACKAGE_ITEM_SPEC = { kind: 'package-list' } as const

/**
 * How a source uses a library: its global in a call or member access, or an attribute it reads.
 * The patterns are anchored on the library's own API so that prose or an unrelated variable
 * (`L` as a length, `math` as a word) is not counted.
 */
const LIBRARY_USAGE: readonly (readonly [Exclude<VisualizationLibrary, 'other'>, RegExp])[] = [
  ['d3', /\bd3\.[a-z]/u],
  ['Chart', /\bnew\s+Chart\s*\(|\bChart\.(?:register|defaults)\b/u],
  ['Plotly', /\bPlotly\.[a-z]/u],
  ['mermaid', /\bmermaid\.[a-z]/u],
  ['Sortable', /\bnew\s+Sortable\s*\(|\bSortable\.create\b/u],
  [
    'L',
    /\bL\.(?:map|marker|tileLayer|geoJSON|circle|circleMarker|polyline|polygon|layerGroup|icon|divIcon|latLng|latLngBounds|control|popup)\b/u,
  ],
  ['maplibregl', /\bmaplibregl\.[A-Za-z]/u],
  ['THREE', /\bTHREE\.[A-Z]/u],
  ['lucide', /\blucide\.[a-z]|\bdata-lucide\b/u],
  ['echarts', /\becharts\.[a-z]/u],
  ['Highcharts', /\bHighcharts\.[a-zA-Z]/u],
  ['vegaEmbed', /\bvegaEmbed\s*\(/u],
  ['anime', /\banime\s*\(|\banime\.[a-z]/u],
  ['gsap', /\bgsap\.[a-z]/u],
  ['p5', /\bnew\s+p5\s*\(/u],
  ['katex', /\bkatex\.[a-z]/u],
  ['marked', /\bmarked\.[a-z]|\bmarked\s*\(/u],
  ['hljs', /\bhljs\.[a-z]/u],
  ['Papa', /\bPapa\.[a-z]/u],
  ['jQuery', /\bjQuery\s*\(|\$\.(?:ajax|getJSON)\b/u],
  ['React', /\bReact\.(?:createElement|useState|useEffect)\b|\bReactDOM\./u],
  ['Vue', /\bVue\.(?:createApp|ref|reactive)\b/u],
  ['Alpine', /\bx-data\s*=|\bAlpine\.[a-z]/u],
  ['Matter', /\bMatter\.[A-Z]/u],
  ['Konva', /\bnew\s+Konva\.[A-Z]/u],
  ['math', /\bmath\.(?:evaluate|parse|compile|matrix)\b/u],
  ['dayjs', /\bdayjs\s*\(/u],
  ['moment', /\bmoment\s*\(/u],
  ['Prism', /\bPrism\.[a-z]/u],
]

/** CDN package names (lowercase, as the CDN lists them) and the library global each one defines. */
const PACKAGE_LIBRARIES: ReadonlyMap<string, Exclude<VisualizationLibrary, 'other'>> = new Map([
  ['d3', 'd3'],
  ['chart.js', 'Chart'],
  ['plotly.js', 'Plotly'],
  ['plotly.js-dist', 'Plotly'],
  ['plotly.js-dist-min', 'Plotly'],
  ['mermaid', 'mermaid'],
  ['sortablejs', 'Sortable'],
  ['sortable', 'Sortable'],
  ['leaflet', 'L'],
  ['maplibre-gl', 'maplibregl'],
  ['three', 'THREE'],
  ['three.js', 'THREE'],
  ['lucide', 'lucide'],
  ['lucide-static', 'lucide'],
  ['echarts', 'echarts'],
  ['highcharts', 'Highcharts'],
  ['vega-embed', 'vegaEmbed'],
  ['animejs', 'anime'],
  ['gsap', 'gsap'],
  ['p5', 'p5'],
  ['p5.js', 'p5'],
  ['katex', 'katex'],
  ['marked', 'marked'],
  ['highlight.js', 'hljs'],
  ['papaparse', 'Papa'],
  ['jquery', 'jQuery'],
  ['react', 'React'],
  ['vue', 'Vue'],
  ['alpinejs', 'Alpine'],
  ['matter-js', 'Matter'],
  ['konva', 'Konva'],
  ['mathjs', 'math'],
  ['dayjs', 'dayjs'],
  ['moment', 'moment'],
  ['prismjs', 'Prism'],
])

const KNOWN_HOSTS: ReadonlyMap<string, VisualizationCdnHost> = new Map(
  USAGE_STATISTICS_VISUALIZATION_CDN_HOSTS.filter((host) => host !== OTHER).map((host) => [
    host,
    host,
  ]),
)
const JSDELIVR_HOSTS: ReadonlySet<string> = new Set(['cdn.jsdelivr.net', 'fastly.jsdelivr.net'])
const ESM_HOSTS: ReadonlySet<string> = new Set(['esm.sh', 'esm.run'])
const TAG_PATTERN = /<(script|link)\b([^>]*)>/giu
const URL_ATTRIBUTE_PATTERN = /\b(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/iu
const MODULE_IMPORT_PATTERN =
  /\b(?:from|import)\s*\(?\s*["']((?:https?:)?\/\/[^"'\s]+)["']|@import\s+(?:url\(\s*)?["']?((?:https?:)?\/\/[^"')\s]+)/giu
const EXACT_VERSION_PATTERN = /^v?(\d+(?:\.\d+){0,2}(?:-[0-9a-z.]+)?)$/iu
const ESM_BUILD_PREFIX_PATTERN = /^v\d+$/u
/** esm.sh serves GitHub and JSR sources under these prefixes: not npm packages. */
const ESM_NON_NPM_PREFIXES: ReadonlySet<string> = new Set(['gh', 'jsr', 'pr'])

/** The scripts and modules a source loads from elsewhere, and every other URL it loads resources from. */
function externalUrls(source: string) {
  const scripts: string[] = []
  const resources: string[] = []
  for (const [, tag, attributes] of source.matchAll(TAG_PATTERN)) {
    const match = URL_ATTRIBUTE_PATTERN.exec(attributes ?? '')
    const url = match?.slice(1).find((group) => group !== undefined)
    if (url === undefined) continue
    if (tag?.toLowerCase() === 'script') scripts.push(url)
    else resources.push(url)
  }
  for (const [, importedModule, importedStyle] of source.matchAll(MODULE_IMPORT_PATTERN)) {
    if (importedModule !== undefined) scripts.push(importedModule)
    if (importedStyle !== undefined) resources.push(importedStyle)
  }
  return { scripts, resources }
}

function parsedUrl(value: string) {
  const absolute = value.startsWith('//') ? `https:${value}` : value
  try {
    const url = new URL(absolute)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null
  } catch {
    return null
  }
}

function hostOf(url: URL) {
  return url.hostname.toLowerCase().replace(/\.$/u, '')
}

/** The package and optional exact version in `segments`: `d3@7.9.0`, or `@scope/name@1`. */
function packageOf(segments: readonly string[]) {
  const [first, second] = segments
  if (first === undefined || first === '') return null
  const scoped = first.startsWith('@')
  const nameAndVersion = scoped ? second : first
  if (nameAndVersion === undefined || (scoped && segments.length < SCOPED_PACKAGE_SEGMENTS)) {
    return null
  }
  const at = nameAndVersion.lastIndexOf('@')
  const bareName = at > 0 ? nameAndVersion.slice(0, at) : nameAndVersion
  const version = at > 0 ? EXACT_VERSION_PATTERN.exec(nameAndVersion.slice(at + 1))?.[1] : undefined
  const name = (scoped ? `${first.slice(1)}/${bareName}` : bareName).toLowerCase()
  const item = version === undefined ? name : `${name}@${version.toLowerCase()}`
  return usageStatisticsFieldError(PACKAGE_ITEM_SPEC, [item]) === undefined ? { name, item } : null
}

function pathSegments(url: URL) {
  return url.pathname.split('/').filter((segment) => segment !== '')
}

/** esm.sh's `/v135/d3@7.9.0/...` and `/*d3@7`: an optional build prefix, then the package. */
function packageOfEsmPath(segments: readonly string[]) {
  const [build, ...afterBuild] = segments
  const path = build !== undefined && ESM_BUILD_PREFIX_PATTERN.test(build) ? afterBuild : segments
  const [first, ...rest] = path
  if (first === undefined || ESM_NON_NPM_PREFIXES.has(first)) return null
  return packageOf([first.replace(/^\*/u, ''), ...rest])
}

/** The package a known CDN URL names: jsDelivr's `npm/`, unpkg, esm.sh and cdnjs' `ajax/libs/`. */
function packageOfCdnUrl(url: URL) {
  const host = hostOf(url)
  const segments = pathSegments(url)
  if (JSDELIVR_HOSTS.has(host)) {
    return segments[0] === 'npm' ? packageOf(segments.slice(1)) : null
  }
  if (host === 'unpkg.com') return packageOf(segments)
  if (ESM_HOSTS.has(host)) return packageOfEsmPath(segments)
  if (host === 'cdnjs.cloudflare.com' && segments[0] === 'ajax' && segments[1] === 'libs') {
    const [name, version] = segments.slice(CDNJS_PACKAGE_SEGMENT)
    return name === undefined ? null : packageOf([`${name}@${version ?? ''}`])
  }
  return null
}

function unique<T>(items: Iterable<T>) {
  return [...new Set(items)].slice(0, USAGE_STATISTICS_MAX_LIST_ITEMS)
}

/**
 * The libraries, CDN hosts and packages a source uses. A script from a host or package this does
 * not recognise counts as the library `other`.
 */
export function summarizeVisualizationSource(source: string) {
  const scanned =
    source.length > MAX_SCANNED_CHARACTERS ? source.slice(0, MAX_SCANNED_CHARACTERS) : source
  const urls = externalUrls(scanned)
  const scriptUrls = new Set(urls.scripts)
  const libraries = new Set<VisualizationLibrary>()
  for (const [library, usage] of LIBRARY_USAGE) {
    if (usage.test(scanned)) libraries.add(library)
  }
  const hosts = new Set<VisualizationCdnHost>()
  const packages = new Set<string>()
  for (const value of [...urls.scripts, ...urls.resources]) {
    const url = parsedUrl(value)
    if (url === null) continue
    const host = hostOf(url)
    hosts.add(KNOWN_HOSTS.get(host) ?? OTHER)
    const named = packageOfCdnUrl(url)
    if (named !== null) packages.add(named.item)
    const library = named === null ? undefined : PACKAGE_LIBRARIES.get(named.name)
    if (library !== undefined) libraries.add(library)
    if (library === undefined && scriptUrls.has(value)) libraries.add(OTHER)
  }
  return {
    libraries: unique([...libraries].sort()),
    cdnHosts: unique([...hosts].sort()),
    packages: unique([...packages].sort()),
  }
}
