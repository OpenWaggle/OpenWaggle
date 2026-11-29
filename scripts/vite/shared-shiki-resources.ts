/**
 * Shiki's grammars, themes and WASM engine, built once under `assets/shiki/` for every renderer
 * build that loads them on demand: the renderer itself (Pierre resolves diff languages on the main
 * thread), the syntax worker and Pierre's diff worker. Vite bundles each worker on its own, so each
 * used to carry its own copy of every grammar it might load: three copies once `@pierre/diffs` 1.6
 * started a Shiki highlighter in its worker.
 *
 * The renderer build emits each grammar, theme and the engine as an entry chunk with a fixed name
 * (`assets/shiki/langs/vue.js`), so Rolldown still minifies them and splits what they share. In
 * every build, a dynamic `import()` of one becomes the external `./shiki/<kind>/<name>.js`, which
 * the browser resolves against the importing chunk: every chunk and worker lives flat in `assets/`,
 * so each context loads the same file, and Chromium's code cache serves its compiled form to the
 * next one.
 */
import type { Plugin, Rolldown } from 'vite'

/** The directory, under the renderer's `assets/`, that holds the shared files. */
export const SHARED_SHIKI_DIRECTORY = 'shiki'
const ASSETS_DIRECTORY = 'assets'
const OUTPUT_EXTENSION = '.js'
const SHIKI_SPECIFIER = /^(?:@shikijs\/|shiki\/wasm$)/u
const ENGINE_SPECIFIER = '@shikijs/engine-oniguruma/wasm-inlined'
/** `shiki/wasm` re-exports the engine's inlined WASM, so the engine file serves both. */
const SHIKI_WASM_REEXPORT = /[\\/]shiki[\\/]dist[\\/]wasm\.mjs$/u

interface SharedResourceKind {
  readonly directory: string
  readonly file: RegExp
}

const RESOURCE_KINDS: readonly SharedResourceKind[] = [
  { directory: 'langs', file: /[\\/]@shikijs[\\/]langs[\\/]dist[\\/]([\w.-]+)\.mjs$/u },
  { directory: 'themes', file: /[\\/]@shikijs[\\/]themes[\\/]dist[\\/]([\w.-]+)\.mjs$/u },
  {
    directory: 'engine',
    file: /[\\/]@shikijs[\\/]engine-oniguruma[\\/]dist[\\/](wasm-inlined)\.mjs$/u,
  },
]

export interface SharedShikiResource {
  readonly directory: string
  readonly name: string
  readonly sourceFile: string
}

/** The shared resource a resolved Shiki file is, or null for any other module. */
export function sharedShikiResource(file: string) {
  for (const kind of RESOURCE_KINDS) {
    const name = kind.file.exec(file)?.[1]
    if (name !== undefined) {
      const resource: SharedShikiResource = { directory: kind.directory, name, sourceFile: file }
      return resource
    }
  }
  return null
}

/** `shiki/langs/vue.js`: the resource's path under `assets/`. */
export function sharedShikiPath(resource: Pick<SharedShikiResource, 'directory' | 'name'>) {
  return `${SHARED_SHIKI_DIRECTORY}/${resource.directory}/${resource.name}${OUTPUT_EXTENSION}`
}

async function resolveShikiResource(
  context: Pick<Rolldown.PluginContext, 'resolve'>,
  source: string,
  importer: string | undefined,
) {
  const resolved = await context.resolve(source, importer, { skipSelf: true })
  if (!resolved || resolved.external) return null
  if (!SHIKI_WASM_REEXPORT.test(resolved.id)) return sharedShikiResource(resolved.id)
  const engine = await context.resolve(ENGINE_SPECIFIER, resolved.id, { skipSelf: true })
  return engine ? sharedShikiResource(engine.id) : null
}

/** Every grammar, theme and engine Shiki can load with `import()`, as module specifiers. */
async function shikiResourceSpecifiers() {
  const { bundledLanguagesInfo, bundledThemesInfo } = await import('shiki')
  return [
    ...bundledLanguagesInfo.map((language) => `@shikijs/langs/${language.id}`),
    ...bundledThemesInfo.map((theme) => `@shikijs/themes/${theme.id}`),
    'shiki/wasm',
  ]
}

/**
 * One set per renderer build: `plugin()` goes in the renderer's plugins and emits the shared
 * chunks, `workerPlugin()` in `worker.plugins`. Vite bundles a worker while it transforms the module
 * that starts it, so every worker has resolved its imports before the renderer's `generateBundle`
 * checks that each one has a chunk.
 */
export function sharedShikiResources() {
  /** Each shared path's source files, from every build that imports it. */
  const imported = new Map<string, Set<string>>()

  function externalizePlugin(name: string) {
    return {
      name,
      apply: 'build',
      enforce: 'pre',
      async resolveId(source, importer, options) {
        if (options.kind !== 'dynamic-import' || !SHIKI_SPECIFIER.test(source)) return null
        const resource = await resolveShikiResource(this, source, importer)
        if (!resource) return null
        const path = sharedShikiPath(resource)
        imported.set(path, (imported.get(path) ?? new Set()).add(resource.sourceFile))
        return { id: `./${sharedShikiPath(resource)}`, external: true }
      },
    } satisfies Plugin
  }

  return {
    plugin() {
      /** Each emitted path and the source file it was built from. */
      const emitted = new Map<string, string>()
      return {
        ...externalizePlugin('openwaggle:shared-shiki-resources'),
        async buildStart() {
          const shikiEntry = await this.resolve('shiki')
          for (const specifier of await shikiResourceSpecifiers()) {
            const resource = await resolveShikiResource(this, specifier, shikiEntry?.id)
            if (!resource) {
              throw new Error(
                `${specifier} is not a Shiki grammar, theme or engine file; update scripts/vite/shared-shiki-resources.ts.`,
              )
            }
            const path = sharedShikiPath(resource)
            if (emitted.has(path)) continue
            emitted.set(path, resource.sourceFile)
            this.emitFile({
              type: 'chunk',
              id: resource.sourceFile,
              fileName: `${ASSETS_DIRECTORY}/${path}`,
              preserveSignature: 'strict',
            })
          }
        },
        generateBundle() {
          const missing = [...imported.keys()].filter((path) => !emitted.has(path))
          if (missing.length > 0) {
            throw new Error(
              `The renderer imports Shiki files it did not build: ${missing.join(', ')}. Update scripts/vite/shared-shiki-resources.ts.`,
            )
          }
          const otherVersions = [...imported].flatMap(([path, sources]) =>
            [...sources].filter((source) => emitted.has(path) && source !== emitted.get(path)),
          )
          if (otherVersions.length > 0) {
            throw new Error(
              `A bundle imports a different copy of Shiki files than the renderer built: ${otherVersions.join(', ')}. Dedupe @shikijs/* so one version is installed.`,
            )
          }
          if (imported.size === 0) {
            throw new Error(
              'No renderer bundle loads a Shiki grammar, theme or engine with import(); the Shiki bundle shape changed, update scripts/vite/shared-shiki-resources.ts.',
            )
          }
        },
      } satisfies Plugin
    },
    workerPlugin() {
      return externalizePlugin('openwaggle:shared-shiki-resources-worker')
    },
  }
}
