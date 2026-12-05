import path from 'node:path'
import { build, type Plugin, type UserConfig } from 'vite'
import {
  WEB_ACCESS_MODULE_FILE_NAME,
  WEB_ACCESS_PEER_PACKAGES,
} from '../../src/main/adapters/pi/web-access/web-access-module-file'

/**
 * A part of the main process's code the main build keeps out of the main bundle, in a CommonJS file
 * of its own beside it, which the main bundle requires by path when the feature is first used.
 *
 * The main bundle is one file that the desktop app, the Session Host and every CLI command read and
 * compile at startup (electron.vite.config.ts), so what only one of them needs, and only once a
 * Session runs, costs all of them its bytes. A lazy module is still one compile-cached file, not
 * the many chunks code splitting would make of the bundle.
 */
export interface MainLazyModule {
  readonly entry: string
  readonly fileName: string
  /** Installed packages the module loads at runtime from `node_modules` rather than bundles. */
  readonly external: readonly string[]
  /**
   * Packages the main bundle holds and hands the module when it loads it, so neither is bundled
   * twice nor loaded twice in one process. Each import of one resolves to a stand-in that reads the
   * package from `slot`, a source module exporting `slotExport(name)`.
   */
  readonly peers: {
    readonly packages: readonly string[]
    readonly slot: string
    readonly slotExport: string
  }
  /** Packages whose source must reach a process only through this module, never the main bundle. */
  readonly owns: readonly string[]
}

/** OpenWaggle's web search fork (src/main/adapters/pi/web-access/web-access-module-file.ts). */
export const WEB_ACCESS_LAZY_MODULE: MainLazyModule = {
  entry: path.resolve('src/main/adapters/pi/web-access/web-access-module-entry.ts'),
  fileName: WEB_ACCESS_MODULE_FILE_NAME,
  // PDFs are read with the copy the attachment parser worker loads (RUNTIME_RESOLVED_PACKAGES).
  external: ['unpdf', 'unpdf/pdfjs'],
  peers: {
    packages: WEB_ACCESS_PEER_PACKAGES,
    slot: path.resolve('src/main/adapters/pi/web-access/web-access-module-peers.ts'),
    slotExport: 'webAccessPeer',
  },
  owns: ['@openwaggle/web-access'],
}

export const MAIN_LAZY_MODULES: readonly MainLazyModule[] = [WEB_ACCESS_LAZY_MODULE]

/** The `define` that tells the main bundle's source its lazy modules are files beside it. */
export const MAIN_LAZY_MODULE_DEFINE = { __OW_WEB_ACCESS_MODULE__: 'true' }

const PEER_MODULE_PREFIX = '\0openwaggle-lazy-module-peer:'

/** The CommonJS body of the stand-in for one peer package: the module the main bundle handed over. */
export function peerModuleSource(peers: MainLazyModule['peers'], specifier: string) {
  return `module.exports = require(${JSON.stringify(peers.slot)}).${peers.slotExport}(${JSON.stringify(specifier)});\n`
}

/** The package a module id under `node_modules` belongs to, or null for the app's own source. */
export function packageOfModule(id: string) {
  const match = /^.*node_modules\/(?<name>@[^/]+\/[^/]+|[^/@][^/]*)\//u.exec(
    id.split(path.sep).join('/'),
  )
  return match?.groups?.name ?? null
}

function packageRoot(specifier: string) {
  const [scope, name] = specifier.split('/')
  return specifier.startsWith('@') && name !== undefined ? `${scope}/${name}` : (scope ?? specifier)
}

/**
 * Resolves the module's peer packages to their stand-ins, and fails the build if a peer package's
 * own source is bundled anyway: through a subpath not listed as a peer, it would be a second copy.
 */
function lazyModulePeersPlugin(module: MainLazyModule) {
  const peerPackages = new Set(module.peers.packages)
  const peerRoots = new Set(module.peers.packages.map(packageRoot))
  return {
    name: 'openwaggle:main-lazy-module-peers',
    enforce: 'pre',
    resolveId: {
      order: 'pre',
      handler(source) {
        return peerPackages.has(source) ? `${PEER_MODULE_PREFIX}${source}` : null
      },
    },
    load(id) {
      if (!id.startsWith(PEER_MODULE_PREFIX)) return null
      return {
        code: peerModuleSource(module.peers, id.slice(PEER_MODULE_PREFIX.length)),
        moduleType: 'js',
      }
    },
    generateBundle(_options, bundle) {
      const bundled = Object.values(bundle)
        .flatMap((output) => (output.type === 'chunk' ? Object.keys(output.modules) : []))
        .filter((id) => {
          const owner = packageOfModule(id)
          return owner !== null && peerRoots.has(owner)
        })
      if (bundled.length === 0) return
      throw new Error(
        `${module.fileName} bundles ${bundled.slice(0, 3).join(', ')}: the main bundle already holds ` +
          'that package. List the imported specifier as a peer of the lazy module.',
      )
    },
  } satisfies Plugin
}

interface MainLazyModuleBuildOptions {
  readonly define?: NonNullable<UserConfig['define']>
  readonly alias?: NonNullable<NonNullable<UserConfig['resolve']>['alias']>
}

/**
 * Bundles one lazy module into `outDir`: a CommonJS file with its own code and source
 * dependencies, minified with names kept and a hidden map like the main bundle. It is written in
 * ASCII: V8 keeps a script's source, as two bytes a character once any character is outside
 * Latin-1, which the HTML readers' entity and math tables are.
 */
export async function buildMainLazyModule(
  module: MainLazyModule,
  outDir: string,
  options: MainLazyModuleBuildOptions = {},
) {
  await build({
    configFile: false,
    logLevel: 'warn',
    define: options.define ?? {},
    resolve: { alias: options.alias ?? [] },
    ssr: { noExternal: true, target: 'node' },
    plugins: [lazyModulePeersPlugin(module)],
    build: {
      ssr: module.entry,
      outDir,
      emptyOutDir: false,
      copyPublicDir: false,
      minify: true,
      sourcemap: 'hidden',
      rolldownOptions: {
        external: [...module.external],
        checks: { bundlerTimings: false },
        output: {
          format: 'cjs',
          entryFileNames: module.fileName,
          codeSplitting: false,
          keepNames: true,
          charset: 'ascii',
        },
      },
    },
  })
}

/**
 * Emits the main bundle's lazy modules (`MAIN_LAZY_MODULES`) beside it after every main build, with
 * the main build's `define` and aliases. Builds that do not emit the app's `index.js` get none.
 */
export function mainLazyModulesPlugin(modules: readonly MainLazyModule[] = MAIN_LAZY_MODULES) {
  let outDir = ''
  let define: NonNullable<UserConfig['define']> = {}
  let alias: NonNullable<NonNullable<UserConfig['resolve']>['alias']> = []
  return {
    name: 'openwaggle:main-lazy-modules',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir)
      define = config.define ?? {}
      alias = config.resolve.alias
    },
    async writeBundle(_options, bundle) {
      if (!('index.js' in bundle)) return
      for (const module of modules) await buildMainLazyModule(module, outDir, { define, alias })
    },
  } satisfies Plugin
}
