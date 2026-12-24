import type { Plugin } from 'vite'
import { chunkEvaluationProblems } from './chunk-evaluation-order'
import { comparablePath } from './comparable-path'
import { ACYCLIC_RENDERER_CHUNKS } from './renderer-chunk-groups'

type Problems = ReturnType<typeof chunkEvaluationProblems>

/** The message a build with early reads fails with. */
function earlyReadsMessage(problems: Problems['earlyReads']) {
  return [
    'The renderer chunks import each other in a cycle and a chunk reads an import before its chunk has run, so the page throws at load and the window stays blank:',
    ...problems.map(
      (problem) =>
        `  ${problem.chunk} reads ${problem.names.join(', ')} from ${problem.dependency} (load order: ${problem.chain.join(' > ')})`,
    ),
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
  const pageId = comparablePath(page)
  return {
    name: 'openwaggle:chunk-evaluation-order',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const code = new Map<string, string>()
        const roots: string[] = []
        const dynamic = new Set<string>()
        const isolatedFiles = new Map<string, string>()
        for (const [file, output] of Object.entries(bundle)) {
          if (output.type !== 'chunk') continue
          code.set(file, output.code)
          if (isolated.includes(output.name)) isolatedFiles.set(output.name, file)
          for (const target of output.dynamicImports) dynamic.add(target)
          const facade = output.facadeModuleId
          if (output.isEntry && facade !== null && comparablePath(facade) === pageId) {
            roots.unshift(file)
          }
        }
        if (roots.length === 0) {
          this.error(
            `No entry chunk is built from ${page}. Vite inlines an entry that only imports other chunks into the HTML before a post generateBundle hook runs, so check that the page's entry script still holds code, or move this plugin's hook earlier.`,
          )
        }
        const missing = isolated.filter((name) => !isolatedFiles.has(name))
        if (missing.length > 0) {
          this.error(
            `No chunk is named ${missing.join(', ')}: a chunk group in scripts/vite/renderer-chunk-groups.ts was renamed or removed, or caught no module.`,
          )
        }
        let problems: Problems
        try {
          problems = chunkEvaluationProblems(
            code,
            [...roots, ...dynamic],
            new Set(isolatedFiles.values()),
          )
        } catch (error) {
          this.error(error instanceof Error ? error.message : String(error))
        }
        const messages = [
          ...(problems.earlyReads.length > 0 ? [earlyReadsMessage(problems.earlyReads)] : []),
          ...(problems.cycles.length > 0 ? [isolatedCyclesMessage(problems.cycles)] : []),
        ]
        if (messages.length > 0) this.error(messages.join('\n\n'))
      },
    },
  } satisfies Plugin
}
