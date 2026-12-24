import type { Plugin } from 'vite'
import { chunkEvaluationProblems } from './chunk-evaluation-order'
import { comparablePath } from './comparable-path'

/** The message a build with early reads fails with. */
function chunkEvaluationOrderMessage(problems: ReturnType<typeof chunkEvaluationProblems>) {
  return [
    'The renderer chunks import each other in a cycle and a chunk reads an import before its chunk has run, so the page throws at load and the window stays blank:',
    ...problems.map(
      (problem) =>
        `  ${problem.chunk} reads ${problem.names.join(', ')} from ${problem.dependency} (load order: ${problem.chain.join(' > ')})`,
    ),
    'A chunk group in scripts/vite/renderer-chunk-groups.ts most likely holds a module that imports app code from a chunk that imports the group back. Leave that module out of the group.',
  ].join('\n')
}

/**
 * Fails the renderer build when its chunks would read an import before the chunk exporting it has
 * run (scripts/vite/chunk-evaluation-order.ts): a blank window that no test, type or size check
 * sees. It walks from the page's entry chunk, then from each chunk a dynamic `import()` loads.
 */
export function chunkEvaluationOrderPlugin(page: string) {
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
        for (const [file, output] of Object.entries(bundle)) {
          if (output.type !== 'chunk') continue
          code.set(file, output.code)
          for (const target of output.dynamicImports) dynamic.add(target)
          const facade = output.facadeModuleId
          if (output.isEntry && facade !== null && comparablePath(facade) === pageId) {
            roots.unshift(file)
          }
        }
        if (roots.length === 0) this.error(`No entry chunk is built from ${page}.`)
        const problems = chunkEvaluationProblems(code, [...roots, ...dynamic])
        if (problems.length > 0) this.error(chunkEvaluationOrderMessage(problems))
      },
    },
  } satisfies Plugin
}
