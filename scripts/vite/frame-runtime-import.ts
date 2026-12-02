import { build, type Plugin, type UserConfig } from 'vite'

/**
 * An import of a typed module's path with `?frame-runtime` appended imports the module built for
 * the browser as one self-contained script: the default export is that script's text. The main process serves
 * the text as a file the page loads by URL (an inline visualization's host runtime) or writes it
 * as one (the visualize skill's kit); it never runs it or splices values into it, so the page
 * receives its values as data. Every build, dev server and test tier that loads main-process code
 * uses this plugin, so tests import the same built script the app ships.
 */
export const FRAME_RUNTIME_QUERY = '?frame-runtime'

type ResolveAlias = NonNullable<NonNullable<UserConfig['resolve']>['alias']>

interface BuiltFrameRuntime {
  readonly code: string
  readonly moduleIds: readonly string[]
}

/** Builds `entry` into one minified, self-contained IIFE script, written nowhere. */
export async function buildFrameRuntime(entry: string, alias: ResolveAlias = []) {
  const output = await build({
    configFile: false,
    logLevel: 'warn',
    publicDir: false,
    resolve: { alias },
    build: {
      write: false,
      emptyOutDir: false,
      copyPublicDir: false,
      minify: true,
      sourcemap: false,
      rolldownOptions: {
        input: entry,
        // Strict, like the module it is built from: a classic script is sloppy unless it says so.
        output: { format: 'iife', codeSplitting: false, strict: true },
      },
    },
  })
  const outputs = Array.isArray(output) ? output : [output]
  const chunks = outputs.flatMap((result) =>
    'output' in result ? result.output.filter((file) => file.type === 'chunk') : [],
  )
  const [chunk, ...others] = chunks
  if (chunk === undefined || others.length > 0) {
    throw new Error(`${entry} must build into exactly one script; it built ${chunks.length}.`)
  }
  return { code: chunk.code, moduleIds: chunk.moduleIds } satisfies BuiltFrameRuntime
}

/**
 * Resolves and loads `?frame-runtime` imports. Each built module is a watched file of the importer,
 * so a watched build or dev server rebuilds the runtime when one of its sources changes.
 */
export function frameRuntimeImportPlugin() {
  let alias: ResolveAlias = []
  return {
    name: 'openwaggle:frame-runtime-import',
    enforce: 'pre',
    configResolved(config) {
      alias = config.resolve.alias
    },
    async resolveId(source, importer) {
      if (!source.endsWith(FRAME_RUNTIME_QUERY)) return null
      const entry = source.slice(0, -FRAME_RUNTIME_QUERY.length)
      const resolved = await this.resolve(entry, importer, { skipSelf: true })
      if (resolved === null) return null
      return `${resolved.id}${FRAME_RUNTIME_QUERY}`
    },
    async load(id) {
      if (!id.endsWith(FRAME_RUNTIME_QUERY)) return null
      const runtime = await buildFrameRuntime(id.slice(0, -FRAME_RUNTIME_QUERY.length), alias)
      for (const moduleId of runtime.moduleIds) this.addWatchFile(moduleId)
      return `export default ${JSON.stringify(runtime.code)}`
    },
  } satisfies Plugin
}
