import path from 'node:path'
import { decodeUnknownOrThrow, parseJsonUnknown, Schema } from '../../src/shared/schema'
import { parseSync } from 'vite'
import { moduleRequests } from './pi-interactive-plan'

/**
 * Which of pi-ai's built modules only its provider APIs use. pi-ai registers each API through a
 * small module that loads the implementation with `import()` on the first request
 * (`api/<name>.lazy.js`: `lazyApi(() => import("./openai-completions.js"))`, and the image APIs'
 * registration). The main bundle is one file, so Rolldown inlines every one of those imports: each
 * process read and compiled every provider's request code at startup, Pi 1.10's Google Interactions
 * API and OpenRouter image chat included. The plan splits pi-ai's modules in two: what pi-ai's
 * entry points reach without those imports stays in the main bundle, and what only they reach goes
 * to the Pi provider APIs module
 * (scripts/vite/pi-provider-apis-lazy-module.ts), which reads the modules it shares with the main
 * bundle from it.
 *
 * It is read from pi-ai's own import statements, so a Pi release moves the line with it.
 */

/** A provider API's module: what pi-ai loads with `import()` on the API's first request. */
const API_MODULE = /^api\/[^/]+\.js$/u
const JAVASCRIPT_EXTENSION = '.js'

/** One `import()` of a provider API by a module of pi-ai, both as paths inside pi-ai's dist. */
export interface PiProviderApiImport {
  readonly importer: string
  readonly file: string
}

export interface PiProviderApisPlan {
  /** pi-ai's `import()` calls of the APIs the module holds. */
  readonly apiImports: readonly PiProviderApiImport[]
  /** The APIs those imports load, as paths inside pi-ai's dist, sorted. */
  readonly apis: readonly string[]
  /** The modules only those imports reach, the APIs among them, sorted. */
  readonly owned: readonly string[]
  /** The modules the main bundle keeps that an owned module imports, sorted. */
  readonly shared: readonly string[]
  /** The packages and Node built-ins an owned module imports, as it names them, sorted. */
  readonly imported: readonly string[]
}

interface ModuleGraph {
  readonly files: (file: string) => readonly string[]
  readonly bare: (file: string) => readonly string[]
}

/** The `import()` calls of a literal relative path in `file`, as paths inside the dist. */
export function literalDynamicImports(file: string, source: string) {
  const { module } = parseSync(file, source, { sourceType: 'module' })
  return module.dynamicImports.flatMap(({ moduleRequest }) => {
    const literal = /^(?<quote>["'`])(?<request>\.{1,2}\/[^"'`$]+)\k<quote>$/u.exec(
      source.slice(moduleRequest.start, moduleRequest.end),
    )
    const request = literal?.groups?.request
    return request === undefined
      ? []
      : [path.posix.normalize(path.posix.join(path.posix.dirname(file), request))]
  })
}

function moduleGraph(read: (file: string) => string) {
  const cache = new Map<string, ReturnType<typeof moduleRequests>>()
  const requestsOf = (file: string) => {
    const known = cache.get(file)
    if (known !== undefined) return known
    // A JSON module (a model catalog) imports nothing.
    const requests = file.endsWith(JAVASCRIPT_EXTENSION)
      ? moduleRequests(file, read(file))
      : { files: [], bare: [], rootExports: [] }
    cache.set(file, requests)
    return requests
  }
  const graph: ModuleGraph = {
    files: (file) => requestsOf(file).files,
    bare: (file) => requestsOf(file).bare,
  }
  return graph
}

/** The modules reachable from `roots` by their imports of each other, but the ones `skip` names. */
function reachable(
  roots: readonly string[],
  graph: ModuleGraph,
  skip: (file: string, imported: string) => boolean,
) {
  const seen = new Set<string>()
  const pending = [...roots]
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    if (seen.has(file)) continue
    seen.add(file)
    for (const imported of graph.files(file)) {
      if (!skip(file, imported)) pending.push(imported)
    }
  }
  return seen
}

/**
 * The plan for the built modules `read` returns the source of, by their paths inside pi-ai's dist.
 * `roots` are the modules anything outside pi-ai may import (`piAiEntryModules`), and `modules`
 * every JavaScript module of pi-ai's. An API one of the roots reaches without an `import()` of it
 * stays in the main bundle with everything it imports.
 */
export function piProviderApisPlan(
  read: (file: string) => string,
  roots: readonly string[],
  modules: readonly string[],
) {
  const graph = moduleGraph(read)
  const candidates = modules
    .toSorted()
    .flatMap((importer) =>
      [...new Set(literalDynamicImports(importer, read(importer)))]
        .filter((file) => API_MODULE.test(file))
        .map((file) => ({ importer, file })),
    )
  const isApiImport = (file: string, imported: string) =>
    candidates.some((candidate) => candidate.importer === file && candidate.file === imported)
  const kept = reachable(roots, graph, isApiImport)
  const apiImports = candidates.filter((candidate) => !kept.has(candidate.file))
  const apis = [...new Set(apiImports.map((candidate) => candidate.file))]
  const owned = [...reachable(apis, graph, () => false)].filter((file) => !kept.has(file))
  const shared = new Set<string>()
  const imported = new Set<string>()
  for (const file of owned) {
    for (const request of graph.files(file)) if (kept.has(request)) shared.add(request)
    for (const request of graph.bare(file)) imported.add(request)
  }
  const plan: PiProviderApisPlan = {
    apiImports,
    apis: apis.toSorted(),
    owned: owned.toSorted(),
    shared: [...shared].toSorted(),
    imported: [...imported].toSorted(),
  }
  return plan
}

/** What pi-ai's package.json says of its entry points. */
const PiAiManifestSchema = Schema.Struct({
  exports: Schema.Record(Schema.String, Schema.Struct({ import: Schema.String })),
  sideEffects: Schema.Array(Schema.String),
})

export type PiAiManifest = typeof PiAiManifestSchema.Type

/** pi-ai's package.json, read as far as the plan needs it. */
export function parsePiAiManifest(raw: string) {
  return decodeUnknownOrThrow(PiAiManifestSchema, parseJsonUnknown(raw))
}

const DIST_PREFIX = './dist/'
const WILDCARD = '*'

function insideDist(file: string) {
  if (!file.startsWith(DIST_PREFIX)) throw new Error(`pi-ai exports ${file}, outside its dist.`)
  return file.slice(DIST_PREFIX.length)
}

/** The module an import of `@earendil-works/pi-ai/<subpath>` loads, by pi-ai's `exports`. */
export function piAiExportFile(manifest: PiAiManifest, subpath: string) {
  const key = subpath === '' ? '.' : `./${subpath}`
  const exact = manifest.exports[key]
  if (exact !== undefined) return insideDist(exact.import)
  for (const [pattern, target] of Object.entries(manifest.exports)) {
    const [prefix, suffix, rest] = pattern.split(WILDCARD)
    if (prefix === undefined || suffix === undefined || rest !== undefined) continue
    if (key.length <= prefix.length + suffix.length) continue
    if (!key.startsWith(prefix) || !key.endsWith(suffix)) continue
    const matched = key.slice(prefix.length, key.length - suffix.length)
    return insideDist(target.import.replace(WILDCARD, matched))
  }
  throw new Error(`pi-ai exports no ${key}.`)
}

const PI_AI_SPECIFIER = /["'](?<specifier>@earendil-works\/pi-ai(?:\/[^"'\s\\]+)?)["']/gu
const PI_AI_PACKAGE = '@earendil-works/pi-ai'

/** The imports of pi-ai named in `source`, as specifiers. */
export function piAiSpecifiersIn(source: string) {
  return [...source.matchAll(PI_AI_SPECIFIER)].flatMap((match) => match.groups?.specifier ?? [])
}

/**
 * The modules of pi-ai anything outside it may import: its entry points that take no wildcard, the
 * modules it declares side effects in, and every module another Pi package imports by specifier
 * (`specifiers`). OpenWaggle's own imports of pi-ai are not read: the main build fails on one that
 * reaches a module the plan moved (scripts/vite/pi-provider-apis-main-plugin.ts).
 */
export function piAiEntryModules(manifest: PiAiManifest, specifiers: readonly string[]) {
  const entries = new Set<string>()
  for (const [key, target] of Object.entries(manifest.exports)) {
    if (!key.includes(WILDCARD)) entries.add(insideDist(target.import))
  }
  for (const file of manifest.sideEffects) entries.add(insideDist(file))
  for (const specifier of specifiers) {
    const subpath = specifier === PI_AI_PACKAGE ? '' : specifier.slice(PI_AI_PACKAGE.length + 1)
    entries.add(piAiExportFile(manifest, subpath))
  }
  return [...entries].toSorted()
}
