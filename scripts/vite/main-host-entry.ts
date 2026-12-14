import path from 'node:path'
import { build, type InlineConfig, type Plugin, type UserConfig } from 'vite'
import { HOST_MAIN_FILE_NAME } from '../../src/main/host-main-file'
import { frameRuntimeImportPlugin } from './frame-runtime-import'
import { lazyExternalRequiresPlugin } from './lazy-external-requires'
import { isLazyMainExternal, rolldownExternalFixPlugin } from './main-externals'
import { mainLazyModulesPlugin } from './main-lazy-modules'
import { nodeBuiltinsPlugin } from './node-builtins'
import { piInteractiveMainPlugin } from './pi-interactive-main-plugin'

/** The Session Host's Node entry (ADR 0084), emitted beside the main bundle. */
export const MAIN_HOST_ENTRY = path.resolve('src/main/host-main.ts')
const MAIN_BUNDLE_FILE_NAME = 'index.js'

type ResolveAlias = NonNullable<NonNullable<UserConfig['resolve']>['alias']>

export interface MainHostBuildInput {
  readonly outDir: string
  readonly define: NonNullable<UserConfig['define']>
  readonly alias: ResolveAlias
  readonly entry?: string
}

/**
 * The plugins that make the Host's bundle resolve what the main bundle's does: Node's built-ins
 * under Bun, externals required where their importer first runs, `?frame-runtime` scripts, the
 * externals list Rolldown reads, the lazy module files' loaders (whose files the main build
 * already wrote beside it), and Pi's index without the terminal UI the Pi interactive file holds.
 */
export function mainHostEntryPlugins() {
  return [
    nodeBuiltinsPlugin(),
    lazyExternalRequiresPlugin(isLazyMainExternal),
    frameRuntimeImportPlugin(),
    rolldownExternalFixPlugin(),
    mainLazyModulesPlugin(),
    piInteractiveMainPlugin(),
  ]
}

/**
 * How the Host's entry is built: one CommonJS file with the main build's `define` and aliases,
 * minified with names kept and a hidden map, as the main bundle is. Rolldown takes no second input
 * without code splitting, so it is a build of its own.
 */
export function mainHostBuildConfig(input: MainHostBuildInput) {
  const config: InlineConfig = {
    configFile: false,
    logLevel: 'warn',
    define: input.define,
    resolve: { alias: input.alias },
    ssr: { noExternal: true, target: 'node' },
    plugins: mainHostEntryPlugins(),
    build: {
      ssr: input.entry ?? MAIN_HOST_ENTRY,
      outDir: input.outDir,
      emptyOutDir: false,
      copyPublicDir: false,
      minify: true,
      sourcemap: 'hidden',
      rolldownOptions: {
        external: ['electron'],
        checks: { bundlerTimings: false },
        output: {
          format: 'cjs',
          entryFileNames: HOST_MAIN_FILE_NAME,
          codeSplitting: false,
          keepNames: true,
          // As the main bundle: V8 keeps an all-Latin-1 source at one byte a character.
          charset: 'ascii',
        },
      },
    },
  }
  return config
}

/**
 * Emits `out/main/host-main.js` after every main build that wrote the app's `index.js`: the Host
 * the desktop app starts with Electron as Node, and a standalone Host runs on Node (ADR 0084).
 */
export function mainHostEntryPlugin(runBuild: (config: InlineConfig) => Promise<unknown> = build) {
  let outDir = ''
  let define: NonNullable<UserConfig['define']> = {}
  let alias: ResolveAlias = []
  return {
    name: 'openwaggle:main-host-entry',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir)
      define = config.define ?? {}
      alias = config.resolve.alias
    },
    async writeBundle(_options, bundle) {
      if (!(MAIN_BUNDLE_FILE_NAME in bundle)) return
      await runBuild(mainHostBuildConfig({ outDir, define, alias }))
    },
  } satisfies Plugin
}
