/**
 * Whether a build's chunks can read an import before the chunk that exports it has run.
 *
 * A browser runs a module's static imports depth first, in the order of its import statements,
 * then the module. When chunks import each other in a cycle, the chunk the walk enters first runs
 * after the others, so a chunk that imports it back runs while its exports are still unset. Rolldown
 * keeps that safe on its own, but a chunk group with `includeDependenciesRecursively: false`
 * (scripts/vite/renderer-chunk-groups.ts) can join modules from both ends of such a chain in one
 * chunk. A cycle is harmless while no chunk on it reads the import at its top level; one that does
 * throws and blanks the window (December 2026: `first-load-shared` closed state -> first-load-shared
 * -> validation -> state, and validation's `Schema.brand(..., SupportedModelId)` read `undefined`).
 *
 * This walks the chunks from each root the way the browser does and reports every import a chunk
 * reads at its top level (scripts/vite/top-level-reads.ts) from a chunk that has not run yet.
 */
import path from 'node:path'
import { parseSync } from 'vite'
import { topLevelReads } from './top-level-reads'

interface ChunkEvaluationProblem {
  /** The chunk that reads the import too early. */
  readonly chunk: string
  /** The chunk it imports, which has not run yet. */
  readonly dependency: string
  /** The imported names the chunk's top level reads. */
  readonly names: readonly string[]
  /** The chunks entered from the root down to `dependency` again: the cycle. */
  readonly chain: readonly string[]
}

interface ChunkRequest {
  readonly file: string
  /** Each local name the import binds, with the name the other chunk exports (`*` for all). */
  readonly names: ReadonlyMap<string, string>
}

interface ParsedChunk {
  readonly program: Program
  readonly requests: readonly ChunkRequest[]
  /**
   * The exports bound to a function declaration: set before any module runs, so reading one
   * early is safe.
   */
  readonly hoisted: ReadonlySet<string>
}

type Program = ReturnType<typeof parseSync>['program']
type Statement = Program['body'][number]

const IMPORTING = new Set(['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration'])

function requestedFile(importer: string, specifier: string) {
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) return null
  return path.posix.normalize(path.posix.join(path.posix.dirname(importer), specifier))
}

function moduleName(name: {
  readonly type: string
  readonly name?: string
  readonly value?: unknown
}) {
  return name.type === 'Identifier' ? String(name.name) : String(name.value)
}

function importedNames(statement: Statement) {
  // An `export ... from` hands the binding on without reading it.
  if (statement.type !== 'ImportDeclaration') return new Map<string, string>()
  return new Map(
    statement.specifiers.map((specifier) => [
      specifier.local.name,
      specifier.type === 'ImportSpecifier'
        ? moduleName(specifier.imported)
        : specifier.type === 'ImportDefaultSpecifier'
          ? 'default'
          : '*',
    ]),
  )
}

function hoistedExports(program: Program) {
  const functions = new Set<string>()
  const hoisted = new Set<string>()
  for (const statement of program.body) {
    const declaration =
      statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement
    if (declaration?.type !== 'FunctionDeclaration' || declaration.id === null) continue
    functions.add(declaration.id.name)
    if (statement !== declaration) hoisted.add(declaration.id.name)
  }
  for (const statement of program.body) {
    if (statement.type !== 'ExportNamedDeclaration' || statement.source !== null) continue
    for (const specifier of statement.specifiers) {
      if (functions.has(moduleName(specifier.local))) hoisted.add(moduleName(specifier.exported))
    }
  }
  return hoisted
}

function parseChunk(file: string, code: string) {
  const { program } = parseSync(file, code, { sourceType: 'module' })
  const requests = program.body.flatMap((statement) => {
    if (!IMPORTING.has(statement.type) || !('source' in statement) || !statement.source) return []
    const target = requestedFile(file, statement.source.value)
    const request: ChunkRequest | null =
      target === null ? null : { file: target, names: importedNames(statement) }
    return request === null ? [] : [request]
  })
  return { program, requests, hoisted: hoistedExports(program) }
}

/** The names `importer` reads at its top level from `request`'s chunk, leaving out hoisted ones. */
function earlyReads(importer: ParsedChunk, request: ChunkRequest, dependency: ParsedChunk | null) {
  const unset = new Set(
    [...request.names]
      .filter(([, exported]) => dependency === null || !dependency.hoisted.has(exported))
      .map(([local]) => local),
  )
  return unset.size === 0 ? [] : [...topLevelReads(importer.program, unset)]
}

/**
 * Every early top-level read when the browser loads `roots[0]` (the page's entry chunk) from
 * nothing, then each later root (a chunk a dynamic `import()` loads) after the first one alone.
 * `code` maps each chunk's file name, relative to the output directory, to its code.
 */
export function chunkEvaluationProblems(
  code: ReadonlyMap<string, string>,
  roots: readonly string[],
) {
  const parsed = new Map<string, ParsedChunk>()
  const chunk = (file: string) => {
    const known = parsed.get(file)
    if (known !== undefined) return known
    const source = code.get(file)
    if (source === undefined) return null
    const fresh = parseChunk(file, source)
    parsed.set(file, fresh)
    return fresh
  }
  const problems = new Map<string, ChunkEvaluationProblem>()
  const walk = (root: string, done: Set<string>) => {
    const entered = new Set<string>()
    const visit = (file: string, chain: readonly string[]) => {
      const current = chunk(file)
      if (current === null) return
      entered.add(file)
      for (const request of current.requests) {
        if (done.has(request.file)) continue
        if (entered.has(request.file)) {
          const names = earlyReads(current, request, chunk(request.file))
          const key = `${file}\0${request.file}`
          if (names.length > 0 && !problems.has(key)) {
            problems.set(key, {
              chunk: file,
              dependency: request.file,
              names,
              chain: [...chain, file, request.file],
            })
          }
          continue
        }
        visit(request.file, [...chain, file])
      }
      entered.delete(file)
      done.add(file)
    }
    visit(root, [])
    return done
  }
  const [first, ...rest] = roots
  if (first === undefined) return []
  const initial = walk(first, new Set())
  for (const root of rest) walk(root, new Set(initial))
  return [...problems.values()]
}
