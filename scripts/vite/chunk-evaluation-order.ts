/**
 * Whether a build's chunks can read an import before the chunk that exports it has run.
 *
 * A browser runs a module's static imports depth first, in the order of its import statements,
 * then the module. When chunks import each other in a cycle, the chunk the walk enters first runs
 * after the others, so a chunk that imports it back runs while its exports are still unset. Rolldown
 * keeps that safe on its own, but a chunk group with `includeDependenciesRecursively: false`
 * (scripts/vite/renderer-chunk-groups.ts) can join modules from both ends of such a chain in one
 * chunk. A cycle is harmless while no chunk on it reads the import at its top level; one that does
 * throws and blanks the window, as #736 did (.agents/memory/source-control.md).
 *
 * This walks the chunks from each root the way the browser does and reports every import a chunk
 * reads at its top level (scripts/vite/top-level-reads.ts) from a chunk that has not run yet. A
 * chunk whose place must not depend on what reads what (a group's chunk) is named `isolated`, and
 * any chunk cycle through it is reported, harmless or not.
 *
 * Not modelled: top-level `await`, a second page entry, worker chunks, and a re-export through a
 * third chunk (an early read of a binding that `dependency` only hands on is treated as unset).
 *
 * An exported function declaration is set before any chunk runs, so reading it early (passing it
 * on, re-exporting it) is safe, but calling it or `new`ing it early runs its body, which can read
 * its own chunk's unset state: such a call is reported. Not followed: the body of a local function
 * the top level calls (an import that body reads early is not checked), a call through
 * `.call`, `.apply` or `(0, fn)()`, which counts only as a read; and the body of an async function
 * called in place counts whole, past its first `await`, which over-reports.
 */
import path from 'node:path'
import { parseSync } from 'vite'
import { topLevelReads } from './top-level-reads'

interface ChunkEvaluationProblem {
  /** The chunk that reads the import too early. */
  readonly chunk: string
  /** The chunk it imports, which has not run yet. */
  readonly dependency: string
  /**
   * The names the chunk's top level reads (`name()` for a hoisted one it calls), as the dependency
   * exports them: in a minified build, its minified export names.
   */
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
   * early is safe, though calling one is not.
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
  const { program, errors } = parseSync(file, code, { sourceType: 'module' })
  // A chunk the walk cannot read would hide its imports and reads: fail rather than pass blind.
  const [error] = errors
  if (error !== undefined) {
    throw new Error(`Could not parse ${file} to check its evaluation order: ${error.message}`)
  }
  // One request per chunk, in the order of its first import, with the names of every import from it.
  const requests = new Map<string, Map<string, string>>()
  for (const statement of program.body) {
    if (!IMPORTING.has(statement.type) || !('source' in statement) || !statement.source) continue
    const target = requestedFile(file, statement.source.value)
    if (target === null) continue
    const names = requests.get(target) ?? new Map<string, string>()
    for (const [local, exported] of importedNames(statement)) names.set(local, exported)
    requests.set(target, names)
  }
  return {
    program,
    requests: [...requests].map(([target, names]) => ({ file: target, names })),
    hoisted: hoistedExports(program),
  }
}

/**
 * The names `importer` uses too early at its top level from `request`'s chunk, as the other chunk
 * exports them. A hoisted function counts only when it is called (`name()`): reading it is safe,
 * but calling it runs a body that can read its own chunk's unset state.
 */
function earlyReads(importer: ParsedChunk, request: ChunkRequest, dependency: ParsedChunk | null) {
  const uses = topLevelReads(importer.program, new Set(request.names.keys()))
  return [...request.names].flatMap(([local, exported]) => {
    if (dependency?.hoisted.has(exported) === true) {
      return uses.called.has(local) ? [`${exported}()`] : []
    }
    return uses.read.has(local) ? [exported] : []
  })
}

/** Parses each chunk once, on first use; `null` for a file the bundle does not hold. */
function chunkReader(code: ReadonlyMap<string, string>) {
  const parsed = new Map<string, ParsedChunk>()
  return (file: string) => {
    const known = parsed.get(file)
    if (known !== undefined) return known
    const source = code.get(file)
    if (source === undefined) return null
    const fresh = parseChunk(file, source)
    parsed.set(file, fresh)
    return fresh
  }
}

type ChunkReader = ReturnType<typeof chunkReader>

/**
 * The shortest chain of static imports from `file` back to itself (`file` first and last), or
 * `null` when `file` sits in no chunk cycle.
 */
function cycleThrough(file: string, chunk: ChunkReader) {
  const previous = new Map<string, string>()
  const pending = [file]
  // The loop reads what it appends: a breadth-first walk.
  for (const current of pending) {
    for (const request of chunk(current)?.requests ?? []) {
      if (request.file === file) {
        const chain = [current]
        for (let step = previous.get(current); step !== undefined; step = previous.get(step)) {
          chain.unshift(step)
        }
        return [...chain, file]
      }
      if (previous.has(request.file) || request.file === file) continue
      previous.set(request.file, current)
      pending.push(request.file)
    }
  }
  return null
}

/**
 * What the walk finds when the browser loads `roots[0]` (the page's entry chunk) from nothing,
 * then each later root (a chunk a dynamic `import()` loads) after the first one alone:
 * `earlyReads`, each import a chunk reads at its top level before its chunk has run, and
 * `cycles`, each chunk of `isolated` that sits in a chunk cycle at all, harmless or not. `code`
 * maps each chunk's file name, relative to the output directory, to its code.
 */
export function chunkEvaluationProblems(
  code: ReadonlyMap<string, string>,
  roots: readonly string[],
  isolated: ReadonlySet<string> = new Set(),
) {
  const chunk = chunkReader(code)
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
  if (first !== undefined) {
    const initial = walk(first, new Set())
    for (const root of rest) walk(root, new Set(initial))
  }
  const cycles = [...isolated].flatMap((file) => {
    const chain = cycleThrough(file, chunk)
    return chain === null ? [] : [{ chunk: file, chain }]
  })
  return { earlyReads: [...problems.values()], cycles }
}
