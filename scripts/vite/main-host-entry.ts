import path from 'node:path'
import { build, type InlineConfig, type Plugin, type UserConfig } from 'vite'
import {
  CLI_BOOT_FILE_NAME,
  CLI_MAIN_FILE_NAME,
  HOST_BOOT_FILE_NAME,
  HOST_MAIN_FILE_NAME,
} from '../../src/main/host-main-file'
import { frameRuntimeImportPlugin } from './frame-runtime-import'
import { lazyExternalRequiresPlugin } from './lazy-external-requires'
import { isLazyMainExternal, rolldownExternalFixPlugin } from './main-externals'
import { mainLazyModulesPlugin } from './main-lazy-modules'
import { nodeBuiltinsPlugin } from './node-builtins'
import {
  STANDALONE_COMMANDS_DEFINE_KEY,
  WITHOUT_WINDOW_DEFINE_KEY,
} from './main-lazy-module-define'
import { piInteractiveMainPlugin } from './pi-interactive-main-plugin'

/** The Session Host's Node entry (ADR 0090), emitted beside the main bundle. */
export const MAIN_HOST_ENTRY = path.resolve('src/main/host-main.ts')
/** The Host's boot entry, which turns on the compile cache before it loads the Host's bundle. */
export const MAIN_HOST_BOOT_ENTRY = path.resolve('src/main/boot/host-boot.ts')
/** The standalone build's commands on Node (ADR 0095), built as the Host's entry is. */
export const MAIN_CLI_ENTRY = path.resolve('src/main/cli-main.ts')
/** Their boot entry, which loads `cli-main.js`, or `host-main.js` for `openwaggle host run`. */
export const MAIN_CLI_BOOT_ENTRY = path.resolve('src/main/boot/cli-boot.ts')
const MAIN_BUNDLE_FILE_NAME = 'index.js'

type ResolveAlias = NonNullable<NonNullable<UserConfig['resolve']>['alias']>

export interface MainHostBuildInput {
  readonly outDir: string
  readonly define: NonNullable<UserConfig['define']>
  readonly alias: ResolveAlias
  readonly entry?: string
  readonly fileName?: string
}

/**
 * Fails the Host's build when anything in it imports `electron`, statically or lazily: the Node
 * Host has no Electron, so a `require("electron")` or `import("electron")` in `host-main.js` would
 * fail only when that code first runs.
 * `host-entry-graph.unit.test.ts` walks the sources; this checks what the bundler resolved.
 */
function hostRefusesElectronPlugin() {
  const plugin: Plugin = {
    name: 'openwaggle:host-refuses-electron',
    generateBundle(_options, bundle) {
      for (const output of Object.values(bundle)) {
        if (
          output.type === 'chunk' &&
          (output.imports.includes('electron') || output.dynamicImports.includes('electron'))
        ) {
          this.error(
            `The Session Host's Node entry imports electron (${output.fileName}); Host code reads Host shell slots instead (ADR 0090).`,
          )
        }
      }
    },
  }
  return plugin
}

/**
 * The plugins that make the Host's bundle resolve what the main bundle's does: Node's built-ins
 * under Bun, externals required where their importer first runs, `?frame-runtime` scripts, the
 * externals list Rolldown reads, the lazy module files' loaders (whose files the main build
 * already wrote beside it), and Pi's index without the terminal UI the Pi interactive file holds.
 */
export function mainHostEntryPlugins() {
  return [
    hostRefusesElectronPlugin(),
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
          entryFileNames: input.fileName ?? HOST_MAIN_FILE_NAME,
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
 * How the Host's boot entry is built: as the desktop app's boot shim (`main-boot-entry.ts`), one
 * small CommonJS file of its own, since every Host start compiles it from source before the cache
 * exists. It loads `host-main.js` at run time, so nothing of the Host's bundle is in it.
 */
export function mainHostBootBuildConfig(input: MainHostBuildInput) {
  const config: InlineConfig = {
    configFile: false,
    logLevel: 'warn',
    define: input.define,
    resolve: { alias: input.alias },
    ssr: { noExternal: true, target: 'node' },
    plugins: [hostRefusesElectronPlugin()],
    build: {
      ssr: input.entry ?? MAIN_HOST_BOOT_ENTRY,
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
          entryFileNames: input.fileName ?? HOST_BOOT_FILE_NAME,
          codeSplitting: false,
          keepNames: true,
        },
      },
    },
  }
  return config
}

/**
 * Emits `out/main/host-main.js` and its boot entry `out/main/host-boot.js` after every main build
 * that wrote the app's `index.js`: the Host the desktop app starts with Electron as Node, and a
 * standalone Host runs on Node (ADR 0090). Then the standalone build's commands, `cli-main.js`
 * and their boot entry `cli-boot.js` (ADR 0095), which the desktop app also ships for the macOS
 * shim's `openwaggle host …` and `status` (ADR 0109).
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
      // Neither the Host nor the commands ever run a window (main-lazy-module-define.ts).
      const withoutWindow = { ...define, [WITHOUT_WINDOW_DEFINE_KEY]: 'true' }
      await runBuild(mainHostBuildConfig({ outDir, define: withoutWindow, alias }))
      await runBuild(mainHostBootBuildConfig({ outDir, define, alias }))
      await runBuild(
        mainHostBuildConfig({
          outDir,
          // The commands never serve a Host request (main-lazy-module-define.ts).
          define: { ...withoutWindow, [STANDALONE_COMMANDS_DEFINE_KEY]: 'true' },
          alias,
          entry: MAIN_CLI_ENTRY,
          fileName: CLI_MAIN_FILE_NAME,
        }),
      )
      await runBuild(
        mainHostBootBuildConfig({
          outDir,
          define,
          alias,
          entry: MAIN_CLI_BOOT_ENTRY,
          fileName: CLI_BOOT_FILE_NAME,
        }),
      )
    },
  } satisfies Plugin
}
