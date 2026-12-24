import path from 'node:path'
import type { Plugin } from 'vite'
import { chunkEvaluationProblems } from './chunk-evaluation-order'
import { comparablePath } from './comparable-path'
import { ACYCLIC_RENDERER_CHUNKS } from './renderer-chunk-groups'

type Problems = ReturnType<typeof chunkEvaluationProblems>

/** The part of a Rolldown output chunk the check reads. */
interface BuiltChunk {
  readonly code: string
  readonly name: string
  readonly isEntry: boolean
  readonly facadeModuleId: string | null
  readonly dynamicImports: readonly string[]
  readonly moduleIds: readonly string[]
}

/** Source modules listed per chunk in a message; the rest are counted. */
const LISTED_MODULES = 4

/**
 * A chunk's source modules under the project's `src/`, for a person to recognise the chunk.
 * `root` is the project directory, as `comparablePath` gives it.
 */
function chunkModules(moduleIds: readonly string[], root: string) {
  const sources = moduleIds.flatMap((id) => {
    const relative = comparablePath(id).slice(root.length + 1)
    return comparablePath(id).startsWith(`${root}/src/`) ? [relative] : []
  })
  if (sources.length === 0) return 'no module under src/'
  const rest = sources.length - LISTED_MODULES
  return [
    ...sources.slice(0, LISTED_MODULES),
    ...(rest > 0 ? [`and ${String(rest)} more`] : []),
  ].join(', ')
}

/** The message a build with early reads fails with. */
function earlyReadsMessage(
  problems: Problems['earlyReads'],
  modules: ReadonlyMap<string, readonly string[]>,
  root: string,
) {
  const holds = (file: string) => `${file} holds ${chunkModules(modules.get(file) ?? [], root)}`
  return [
    "The renderer chunks import each other in a cycle and a chunk reads an import before its chunk has run, so the page throws at load and the window stays blank. The names are the build's minified export names; a name with () is a hoisted function the chunk calls:",
    ...problems.flatMap((problem) => [
      `  ${problem.chunk} reads ${problem.names.join(', ')} from ${problem.dependency} (load order: ${problem.chain.join(' > ')})`,
      `    ${holds(problem.chunk)}`,
      `    ${holds(problem.dependency)}`,
    ]),
    'A chunk group in scripts/vite/renderer-chunk-groups.ts most likely holds a module that imports app code from a chunk that imports the group back. Leave that module out of the group.',
  ].join('\n')
}

/** The message a build fails with when a chunk that must sit in no cycle sits in one. */
function isolatedCyclesMessage(cycles: Problems['cycles']) {
  return [
    'A chunk that must sit in no chunk cycle sits in one. Its module order is then luck, even while nothing reads an import early:',
    ...cycles.map((cycle) => `  ${cycle.chunk}: ${cycle.chain.join(' > ')}`),
    'A member of its group in scripts/vite/renderer-chunk-groups.ts imports app code whose chunk imports the group back. Add that code to the group with what it imports, or leave the member out.',
  ].join('\n')
}

/** The project directory of the renderer page `<root>/src/renderer/index.html`. */
function projectRoot(page: string) {
  return comparablePath(path.resolve(path.dirname(page), '..', '..'))
}

/** What the walk needs from the chunks: their code and modules, the roots, the isolated files. */
function readChunks(
  chunks: Readonly<Record<string, BuiltChunk>>,
  page: string,
  isolated: readonly string[],
) {
  const pageId = comparablePath(page)
  const code = new Map<string, string>()
  const modules = new Map<string, readonly string[]>()
  let entry: string | undefined
  const dynamic = new Set<string>()
  const isolatedFiles = new Map<string, string[]>()
  for (const [file, chunk] of Object.entries(chunks)) {
    code.set(file, chunk.code)
    modules.set(file, chunk.moduleIds)
    if (isolated.includes(chunk.name)) {
      isolatedFiles.set(chunk.name, [...(isolatedFiles.get(chunk.name) ?? []), file])
    }
    for (const target of chunk.dynamicImports) dynamic.add(target)
    const facade = chunk.facadeModuleId
    if (chunk.isEntry && facade !== null && comparablePath(facade) === pageId) entry = file
  }
  return { code, modules, entry, dynamic, isolatedFiles }
}

/**
 * Why the build must fail, or `null`: the check behind the plugin's `generateBundle`, over the
 * output chunks it reads. `page` is the HTML input, `isolated` the names of chunks that must sit
 * in no chunk cycle.
 */
export function chunkEvaluationOrderFailure(
  chunks: Readonly<Record<string, BuiltChunk>>,
  page: string,
  isolated: readonly string[],
) {
  const { code, modules, entry, dynamic, isolatedFiles } = readChunks(chunks, page, isolated)
  if (entry === undefined) {
    return `No entry chunk is built from ${page}. Vite inlines an entry that only imports other chunks into the HTML before a post generateBundle hook runs, so check that the page's entry script still holds code, or move this plugin's hook earlier.`
  }
  const missing = isolated.filter((name) => !isolatedFiles.has(name))
  if (missing.length > 0) {
    return `No chunk is named ${missing.join(', ')}: a chunk group in scripts/vite/renderer-chunk-groups.ts was renamed or removed, or caught no module.`
  }
  const shared = [...isolatedFiles].filter(([, files]) => files.length > 1)
  if (shared.length > 0) {
    return `More than one chunk carries a name that must sit in no chunk cycle, so the check cannot tell the group's chunk: ${shared.map(([name, files]) => `${name} (${files.join(', ')})`).join('; ')}. Rename the lazy entry or group that took the name.`
  }
  let problems: Problems
  try {
    problems = chunkEvaluationProblems(
      code,
      [entry, ...dynamic],
      new Set([...isolatedFiles.values()].flat()),
    )
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  const messages = [
    ...(problems.earlyReads.length > 0
      ? [earlyReadsMessage(problems.earlyReads, modules, projectRoot(page))]
      : []),
    ...(problems.cycles.length > 0 ? [isolatedCyclesMessage(problems.cycles)] : []),
  ]
  return messages.length > 0 ? messages.join('\n\n') : null
}

/**
 * Fails the renderer build when its chunks would read an import before the chunk exporting it has
 * run (scripts/vite/chunk-evaluation-order.ts): a blank window that no test, type or size check
 * sees. It walks from the page's entry chunk, then from each chunk a dynamic `import()` loads.
 * It also fails when a chunk named in `isolated` (a group's name; the renderer's
 * `ACYCLIC_RENDERER_CHUNKS` by default) sits in any chunk cycle, or is not built at all.
 */
export function chunkEvaluationOrderPlugin(
  page: string,
  isolated: readonly string[] = ACYCLIC_RENDERER_CHUNKS,
) {
  return {
    name: 'openwaggle:chunk-evaluation-order',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const chunks = Object.fromEntries(
          Object.entries(bundle).flatMap(([file, output]) =>
            output.type === 'chunk' ? [[file, output] as const] : [],
          ),
        )
        const failure = chunkEvaluationOrderFailure(chunks, page, isolated)
        if (failure !== null) this.error(failure)
      },
    },
  } satisfies Plugin
}
