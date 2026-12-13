import type { Plugin } from 'vite'
import { comparablePath } from './comparable-path'

/** The part of a Rolldown output chunk this plugin reads. */
interface BundleFile {
  readonly type: 'chunk' | 'asset'
  readonly isEntry?: boolean
  readonly facadeModuleId?: string | null
  readonly imports?: readonly string[]
}

/**
 * Every chunk the page's entry imports statically, the entry included: what `index.html` has
 * loaded and evaluated before any of the renderer's code can call `import()`. `page` is the HTML
 * input, as `path.resolve` gives it: with backslashes on Windows, where Vite's ids have forward
 * slashes, so both are compared as `comparablePath`. Other entry chunks are not loaded by the page:
 * the Shiki grammars, themes and engines that `shared-shiki-resources.ts` emits are entries too, and
 * load only when a highlighter imports them.
 */
export function initialChunkFiles(bundle: Readonly<Record<string, BundleFile>>, page: string) {
  const pageId = comparablePath(page)
  const pending = Object.entries(bundle).flatMap(([file, output]) =>
    output.type === 'chunk' &&
    output.isEntry === true &&
    typeof output.facadeModuleId === 'string' &&
    comparablePath(output.facadeModuleId) === pageId
      ? [file]
      : [],
  )
  if (pending.length === 0) {
    throw new Error(
      `No entry chunk is built from ${page}; update scripts/vite/initial-chunk-preloads.ts.`,
    )
  }
  const initial = new Set<string>()
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    if (initial.has(file)) continue
    initial.add(file)
    pending.push(...(bundle[file]?.imports ?? []))
  }
  return initial
}

/**
 * What a preload list keeps: a dynamic import's (`js`) loses the initial chunks, the page's own
 * (`html`) is what loads them and stays whole.
 */
export function preloadDependencies(
  dependencies: readonly string[],
  initial: ReadonlySet<string>,
  hostType: 'html' | 'js',
) {
  return hostType === 'html'
    ? [...dependencies]
    : dependencies.filter((dependency) => !initial.has(dependency))
}

/**
 * Leaves the page's initial chunks out of each dynamic import's preload list. Vite lists every
 * chunk the imported one reaches, so each lazy chunk carried the names of the hundred-odd chunks
 * `index.html` already loaded, and its preload helper looked each one up in the document on every
 * first load. Those names were three quarters of the entry's preload table and were repeated in
 * every chunk that imports another lazily. The chunks a lazy load still needs are listed as before.
 *
 * The plugin reads the bundle before Vite writes the lists (`generateBundle`, ordered first), and
 * `resolveDependencies` goes in `build.modulePreload`.
 */
export function initialChunkPreloads(page: string) {
  let initial: ReadonlySet<string> = new Set()
  const plugin = {
    name: 'openwaggle:initial-chunk-preloads',
    apply: 'build',
    generateBundle: {
      order: 'pre',
      handler(_options, bundle) {
        initial = initialChunkFiles(bundle, page)
      },
    },
  } satisfies Plugin
  const resolveDependencies = (
    _file: string,
    dependencies: string[],
    context: { readonly hostType: 'html' | 'js' },
  ) => preloadDependencies(dependencies, initial, context.hostType)
  return { plugin, resolveDependencies }
}
