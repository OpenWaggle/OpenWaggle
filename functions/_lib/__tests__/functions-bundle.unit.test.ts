import fs from 'node:fs'
import { builtinModules } from 'node:module'
import path from 'node:path'
import { build, type Plugin } from 'vite'
import { describe, expect, it } from 'vitest'

const ROOT = process.cwd()
const FUNCTIONS_DIRECTORY = path.join(ROOT, 'functions')
/** Every route file; wrangler bundles them into one Worker. */
const ENTRIES = [
  'functions/api/v1/[[path]].ts',
  'functions/download.ts',
  'functions/install.sh.ts',
  'functions/install.ts',
]
const BUILTINS: ReadonlySet<string> = new Set(builtinModules)
/** Wrangler turns every `onRequest*` export of any file under functions/ into a route. */
const ROUTE_EXPORT =
  /\bexport\s+(?:async\s+)?(?:function\*?|const|let|var|class)\s+(?<name>onRequest\w*)|\bexport\s*\{[^}]*\bonRequest\w*/u

/** Fails the bundle on any Node built-in, which the Workers runtime does not provide. */
function forbidNodeBuiltins() {
  return {
    name: 'forbid-node-builtins',
    enforce: 'pre',
    resolveId(source) {
      if (source.startsWith('node:') || BUILTINS.has(source)) {
        throw new Error(`The Pages Function imports the Node built-in ${source}`)
      }
      return null
    },
  } satisfies Plugin
}

function typeScriptFiles(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name)
    if (entry.isDirectory()) return typeScriptFiles(entryPath)
    return entry.name.endsWith('.ts') ? [entryPath] : []
  })
}

async function bundleEntry(entry: string) {
  const result = await build({
    configFile: false,
    root: ROOT,
    logLevel: 'silent',
    publicDir: false,
    plugins: [forbidNodeBuiltins()],
    build: {
      write: false,
      minify: false,
      emptyOutDir: false,
      lib: { entry: path.join(ROOT, entry), formats: ['es'], fileName: 'functions-worker' },
      rolldownOptions: { platform: 'neutral' },
    },
  })
  const outputs = Array.isArray(result) ? result : [result]
  return outputs.flatMap((output) => ('output' in output ? output.output : []))
}

describe('Pages Functions bundle', () => {
  it.each(ENTRIES)(
    'bundles %s for the Workers runtime without Node built-ins or externals',
    async (entry) => {
      const chunks = (await bundleEntry(entry)).filter((output) => output.type === 'chunk')

      expect(chunks).toHaveLength(1)
      const [chunk] = chunks
      expect(chunk?.type === 'chunk' && chunk.exports).toEqual(['onRequest'])
      expect(chunk?.type === 'chunk' && [...chunk.imports, ...chunk.dynamicImports]).toEqual([])
    },
  )

  it('declares routes only in the API catch-all, the Download redirect and the install shortcut', () => {
    const routeFiles = typeScriptFiles(FUNCTIONS_DIRECTORY)
      .filter((file) => ROUTE_EXPORT.test(fs.readFileSync(file, 'utf8')))
      .map((file) => path.relative(ROOT, file).split(path.sep).join('/'))

    expect(routeFiles.sort()).toEqual([...ENTRIES].sort())
  })
})
