import path from 'node:path'
import { parseSync } from 'vite'

/**
 * Which of Pi's built modules only its own terminal UI and CLI use. pi-coding-agent's index
 * re-exports them (`main`, `InteractiveMode`, the UI components an extension may import), and Pi's
 * extension loader hands that whole index to extensions, so the main bundle held all of it: 109
 * modules OpenWaggle never runs. The plan splits Pi's modules in two: what the index reaches
 * without those re-exports stays in the main bundle, and what only they reach goes to the Pi
 * interactive module (scripts/vite/pi-interactive-lazy-module.ts), which reads the modules it
 * shares with the main bundle from it.
 *
 * It is read from Pi's own import statements, so a Pi release moves the line with it.
 */

/** The modules Pi's index re-exports that only Pi's terminal UI and CLI need, as it names them. */
export const PI_INTERACTIVE_ROOTS = [
  './main.js',
  './modes/index.js',
  './modes/interactive/components/index.js',
] as const

const INDEX = 'index.js'

/** One re-export statement of the index: where it is in the source, and what it exports. */
export interface PiInteractiveRootExport {
  readonly start: number
  readonly end: number
  /** The module it re-exports from, as a path inside Pi's dist. */
  readonly file: string
  readonly names: readonly string[]
}

export interface PiInteractivePlan {
  /** The index's re-exports of `PI_INTERACTIVE_ROOTS`. */
  readonly rootExports: readonly PiInteractiveRootExport[]
  /** The modules only those re-exports reach, as paths inside Pi's dist, sorted. */
  readonly owned: readonly string[]
  /** The modules the main bundle keeps that an owned module imports, sorted. */
  readonly shared: readonly string[]
  /** The packages and Node built-ins an owned module imports, as it names them, sorted. */
  readonly imported: readonly string[]
}

interface ModuleRequests {
  /** Imports of Pi's own modules, as paths inside its dist. */
  readonly files: readonly string[]
  /** Every other import, as written. */
  readonly bare: readonly string[]
  readonly rootExports: readonly PiInteractiveRootExport[]
}

type ModuleRecord = ReturnType<typeof parseSync>['module']

function isRelative(request: string) {
  return request.startsWith('./') || request.startsWith('../')
}

/** A relative request of `file` as a path inside the dist, with forward slashes on every OS. */
function requestedFile(file: string, request: string) {
  return path.posix.normalize(path.posix.join(path.posix.dirname(file), request))
}

/** Every module a module imports: statically, as a re-export, and with `import()` of a literal. */
function requestsOf(source: string, module: ModuleRecord) {
  const requests = new Set<string>()
  for (const statement of module.staticImports) requests.add(statement.moduleRequest.value)
  for (const statement of module.staticExports) {
    for (const { moduleRequest } of statement.entries) {
      if (moduleRequest !== null) requests.add(moduleRequest.value)
    }
  }
  for (const { moduleRequest } of module.dynamicImports) {
    // An `import()` of anything but a literal names no module this can read; Pi uses it for files
    // it finds at runtime.
    const literal = /^(?<quote>["'`])(?<request>[^"'`$]+)\k<quote>$/u.exec(
      source.slice(moduleRequest.start, moduleRequest.end),
    )
    if (literal?.groups?.request !== undefined) requests.add(literal.groups.request)
  }
  return [...requests]
}

/** The module's re-exports of `PI_INTERACTIVE_ROOTS`, each `export { name, … } from "<root>"`. */
function rootExportsOf(file: string, module: ModuleRecord) {
  return module.staticExports.flatMap((statement) => {
    const from = new Set(statement.entries.flatMap((entry) => entry.moduleRequest?.value ?? []))
    const [request] = from
    if (request === undefined || !PI_INTERACTIVE_ROOTS.some((root) => root === request)) return []
    // The only form the module's build writes again (`rootExportsSource`).
    const names = statement.entries.flatMap((entry) =>
      entry.importName.kind === 'Name' && entry.importName.name === entry.exportName.name
        ? (entry.exportName.name ?? [])
        : [],
    )
    if (from.size !== 1 || names.length !== statement.entries.length) {
      throw new Error(
        `${file} re-exports ${request} in a form the Pi interactive plan cannot read.`,
      )
    }
    const root: PiInteractiveRootExport = {
      start: statement.start,
      end: statement.end,
      file: requestedFile(file, request),
      names,
    }
    return [root]
  })
}

/** What one built module imports, and its re-exports of the terminal UI's modules. */
export function moduleRequests(file: string, source: string) {
  const { module } = parseSync(file, source, { sourceType: 'module' })
  const requests = requestsOf(source, module)
  const result: ModuleRequests = {
    files: requests.filter(isRelative).map((request) => requestedFile(file, request)),
    bare: requests.filter((request) => !isRelative(request)),
    rootExports: rootExportsOf(file, module),
  }
  return result
}

/** The modules reachable from `roots` by their imports of each other. */
function reachable(
  roots: readonly string[],
  read: (file: string) => ModuleRequests,
  skip: (file: string, imported: string) => boolean,
) {
  const seen = new Set<string>()
  const pending = [...roots]
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    if (seen.has(file)) continue
    seen.add(file)
    for (const imported of read(file).files) {
      if (!skip(file, imported)) pending.push(imported)
    }
  }
  return seen
}

/**
 * The plan for the built modules `read` returns the source of, by their paths inside Pi's dist.
 * Fails when the index no longer re-exports each root in a statement of its own: the main build
 * removes exactly those statements.
 */
export function piInteractivePlan(read: (file: string) => string) {
  const cache = new Map<string, ModuleRequests>()
  const requestsOfFile = (file: string) => {
    const known = cache.get(file)
    if (known !== undefined) return known
    const requests = moduleRequests(file, read(file))
    cache.set(file, requests)
    return requests
  }
  const { rootExports } = requestsOfFile(INDEX)
  const roots = rootExports.map((root) => root.file)
  if (roots.length !== PI_INTERACTIVE_ROOTS.length || new Set(roots).size !== roots.length) {
    throw new Error(
      `Pi's index re-exports ${roots.join(', ') || 'none'} of its terminal UI's modules, not each ` +
        `of ${PI_INTERACTIVE_ROOTS.join(', ')} once (scripts/vite/pi-interactive-plan.ts).`,
    )
  }
  const kept = reachable([INDEX], requestsOfFile, (file, imported) => {
    return file === INDEX && roots.includes(imported)
  })
  const owned = [...reachable(roots, requestsOfFile, () => false)].filter((file) => !kept.has(file))
  const shared = new Set<string>()
  const imported = new Set<string>()
  for (const file of owned) {
    const requests = requestsOfFile(file)
    for (const request of requests.files) if (kept.has(request)) shared.add(request)
    for (const request of requests.bare) imported.add(request)
  }
  const plan: PiInteractivePlan = {
    rootExports,
    owned: owned.toSorted(),
    shared: [...shared].toSorted(),
    imported: [...imported].toSorted(),
  }
  return plan
}
