import path from 'node:path'
import { build, type Plugin, type UserConfig } from 'vite'
import { FAST_GLOB_LAZY_MODULE } from './fast-glob-lazy-module'
import { FILE_FORMAT_LAZY_MODULES } from './file-format-lazy-modules'
import { HIGHLIGHT_LANGUAGES_LAZY_MODULE } from './highlight-languages-lazy-module'
import { HOST_BROWSER_LAZY_MODULE } from './host-browser-lazy-module'
import { HTTP_SERVER_LAZY_MODULE } from './http-server-lazy-module'
import { JITI_LAZY_MODULE } from './jiti-lazy-module'
import { bundledPeerSources, peerSourceOf } from './main-lazy-module-source-peers'
import * as lazyModuleStandIns from './main-lazy-module-stand-ins'
import { MCP_SDK_LAZY_MODULES } from './mcp-sdk-lazy-modules'
import { nodeBuiltinsPlugin } from './node-builtins'
import { PI_INTERACTIVE_LAZY_MODULE } from './pi-interactive-lazy-module'
import { PI_PROVIDER_APIS_LAZY_MODULE } from './pi-provider-apis-lazy-module'
import { GOOGLE_GENAI_LAZY_MODULE, OPENAI_LAZY_MODULE } from './provider-sdk-lazy-modules'
import { SERVER_CLI_LAZY_MODULE } from './server-cli-lazy-module'
import { UNDICI_LAZY_MODULE } from './undici-lazy-module'
import { ANTHROPIC_LAZY_MODULE, AWS_SDK_LAZY_MODULE } from './anthropic-bedrock-lazy-modules'
import { WEB_ACCESS_LAZY_MODULE } from './web-access-lazy-module'
import { WORKSPACE_HANDOFF_LAZY_MODULE } from './workspace-handoff-lazy-module'
import { WS_LAZY_MODULE } from './ws-lazy-module'
import { SOURCE_CONTROL_LAZY_MODULES } from './pull-request-tools-lazy-module'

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
   * twice nor loaded twice in one process. None when the module imports nothing the bundle holds.
   */
  readonly peers?: MainLazyModulePeers
  /** Packages whose source must reach a process only through this module, never the main bundle. */
  readonly owns: readonly string[]
  /**
   * For a module built from a package's own entry: the package specifiers that, in the main build
   * only, resolve to each group's `loader` instead, a source module that requires this file by path
   * and exports what they would. The module's own build still resolves them to the package.
   */
  readonly replaces?:
    | lazyModuleStandIns.MainLazyModuleReplacement
    | readonly lazyModuleStandIns.MainLazyModuleReplacement[]
  /** Files of the packages it `owns` the main bundle holds too, as paths inside the package. */
  readonly shares?: readonly string[]
  /** Package files the main bundle keeps, each with what takes its place in the module's build. */
  readonly standIns?: readonly lazyModuleStandIns.MainLazyModuleStandIn[]
  /**
   * For a module cut out of a package the main bundle keeps the rest of: the files of that package
   * that must reach a process only through this module, as paths inside the package.
   */
  readonly ownsFiles?: { readonly package: string; readonly files: readonly string[] }
  /** Plugins of the module's own build, before the ones its `peers` and `standIns` add. */
  readonly plugins?: readonly Plugin[]
}

/**
 * Each import of a peer package resolves to a stand-in that reads the package from `slot`, a source
 * module exporting `slotExport(name)`.
 */
export interface MainLazyModulePeers {
  readonly packages: readonly string[]
  /**
   * For a module built from OpenWaggle's own source: the source modules of the main bundle it
   * imports, as paths from the checkout (`src/main/logger.ts`). Each import that resolves to one
   * resolves to a stand-in that reads it from `slot` under that path, so the module shares the main
   * bundle's state (a lock, a registry, a logger) instead of holding a copy of it. Such a module
   * may hold no module a main chunk holds (`check:main-bundle`).
   */
  readonly sources?: readonly string[]
  readonly slot: string
  readonly slotExport: string
}

export const MAIN_LAZY_MODULES: readonly MainLazyModule[] = [
  WEB_ACCESS_LAZY_MODULE,
  JITI_LAZY_MODULE,
  OPENAI_LAZY_MODULE,
  GOOGLE_GENAI_LAZY_MODULE,
  HIGHLIGHT_LANGUAGES_LAZY_MODULE,
  UNDICI_LAZY_MODULE,
  ...MCP_SDK_LAZY_MODULES,
  HTTP_SERVER_LAZY_MODULE,
  ANTHROPIC_LAZY_MODULE,
  AWS_SDK_LAZY_MODULE,
  PI_INTERACTIVE_LAZY_MODULE,
  WORKSPACE_HANDOFF_LAZY_MODULE,
  HOST_BROWSER_LAZY_MODULE,
  SERVER_CLI_LAZY_MODULE,
  PI_PROVIDER_APIS_LAZY_MODULE,
  ...FILE_FORMAT_LAZY_MODULES,
  FAST_GLOB_LAZY_MODULE,
  WS_LAZY_MODULE,
  ...SOURCE_CONTROL_LAZY_MODULES,
]

const PEER_MODULE_PREFIX = '\0openwaggle-lazy-module-peer:'

/** The CommonJS body of the stand-in for one peer package: the module the main bundle handed over. */
export function peerModuleSource(peers: MainLazyModulePeers, specifier: string) {
  return `module.exports = require(${JSON.stringify(peers.slot)}).${peers.slotExport}(${JSON.stringify(specifier)});\n`
}

/** The package a module id under `node_modules` belongs to, or null for the app's own source. */
export function packageOfModule(id: string) {
  const match = /^.*node_modules\/(?<name>@[^/]+\/[^/]+|[^/@][^/]*)\//u.exec(
    id.replaceAll('\\', '/'),
  )
  return match?.groups?.name ?? null
}

function packageRoot(specifier: string) {
  const [scope, name] = specifier.split('/')
  return specifier.startsWith('@') && name !== undefined ? `${scope}/${name}` : (scope ?? specifier)
}

/** The id of the stand-in an import of `specifier` resolves to, or null when it is no peer. */
export function peerStandInId(peers: MainLazyModulePeers, specifier: string) {
  return peers.packages.includes(specifier) ? `${PEER_MODULE_PREFIX}${specifier}` : null
}

/**
 * The bundled modules that are a peer package's own source. Through a subpath not listed as a
 * peer, the package would be in the process twice: the main bundle's copy and this one.
 */
export function bundledPeerModules(peers: MainLazyModulePeers, moduleIds: readonly string[]) {
  const peerRoots = new Set(peers.packages.map(packageRoot))
  return moduleIds.filter((id) => {
    const owner = packageOfModule(id)
    return owner !== null && peerRoots.has(owner)
  })
}

/** Resolves the module's peer packages to their stand-ins, and fails a build that bundles one. */
function lazyModulePeersPlugin(fileName: string, peers: MainLazyModulePeers) {
  return {
    name: 'openwaggle:main-lazy-module-peers',
    enforce: 'pre',
    resolveId: {
      order: 'pre',
      async handler(source, importer, options) {
        const peer = peerStandInId(peers, source)
        if (peer !== null || peers.sources === undefined) return peer
        if (importer === undefined || source.startsWith('\0')) return null
        const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
        if (resolved === null || resolved.external === true) return null
        const peerSource = peerSourceOf(peers.sources, resolved.id)
        return peerSource === null ? null : `${PEER_MODULE_PREFIX}${peerSource}`
      },
    },
    load(id) {
      if (!id.startsWith(PEER_MODULE_PREFIX)) return null
      return {
        code: peerModuleSource(peers, id.slice(PEER_MODULE_PREFIX.length)),
        moduleType: 'js',
      }
    },
    generateBundle(_options, bundle) {
      const modules = Object.values(bundle).flatMap((output) =>
        output.type === 'chunk' ? Object.keys(output.modules) : [],
      )
      const bundled = [
        ...bundledPeerModules(peers, modules),
        ...bundledPeerSources(peers.sources, modules),
      ]
      if (bundled.length === 0) return
      throw new Error(
        `${fileName} bundles ${bundled.slice(0, 3).join(', ')}: the main bundle already holds ` +
          'that package or module. List the imported specifier or source as a peer of the lazy module.',
      )
    },
  } satisfies Plugin
}

export interface MainLazyModuleBuildOptions {
  readonly define?: NonNullable<UserConfig['define']>
  readonly alias?: NonNullable<NonNullable<UserConfig['resolve']>['alias']>
}

/**
 * Bundles one lazy module into `outDir`: a CommonJS file with its own code and source
 * dependencies, minified with names kept and a hidden map like the main bundle. It is written in
 * ASCII: V8 keeps a script's source, as two bytes a character once any character is outside
 * Latin-1, which the HTML readers' entity and math tables and Babel's identifier tables are.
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
    plugins: [
      nodeBuiltinsPlugin(),
      ...(module.plugins ?? []),
      ...(module.peers === undefined ? [] : [lazyModulePeersPlugin(module.fileName, module.peers)]),
      ...lazyModuleStandIns.lazyModuleStandInsPlugins(module.fileName, module.standIns),
    ],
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
          // jiti's entry exports `createJiti` and a default; the loaders read named exports only.
          exports: 'named',
          entryFileNames: module.fileName,
          codeSplitting: false,
          keepNames: true,
          charset: 'ascii',
        },
      },
    },
  })
}

function replacementsOf(replaces: MainLazyModule['replaces']) {
  if (replaces === undefined) return []
  return 'loader' in replaces ? [replaces] : replaces
}

/** The source module the main bundle imports in place of `specifier`, or null for the package. */
export function mainBundleLoaderOf(
  specifier: string,
  modules: readonly MainLazyModule[] = MAIN_LAZY_MODULES,
) {
  return (
    modules
      .flatMap((candidate) => replacementsOf(candidate.replaces))
      .find((entry) => entry.specifiers.includes(specifier))?.loader ?? null
  )
}

/** Whether a main build wrote the app's own bundle: a build of something else gets no lazy modules. */
export function emitsMainLazyModules(writtenFiles: readonly string[]) {
  return writtenFiles.includes('index.js')
}

/**
 * The source files the lazy modules are built from. Their builds are not part of the main build's
 * module graph, so the main build watches these: a dev rebuild then follows an edit of one.
 */
export function lazyModuleWatchFiles(modules: readonly MainLazyModule[] = MAIN_LAZY_MODULES) {
  return modules.flatMap((module) => [
    module.entry,
    ...(module.peers === undefined ? [] : [module.peers.slot]),
    ...(module.standIns ?? []).map((standIn) => standIn.module),
  ])
}

/**
 * Builds every lazy module into `outDir`. The builds are independent and run together, so a dev
 * rebuild waits for the slowest rather than their sum. Every build settles before a failure is
 * reported, so none is still writing after it.
 */
export async function buildMainLazyModules(
  modules: readonly MainLazyModule[],
  outDir: string,
  options: MainLazyModuleBuildOptions,
  buildModule: typeof buildMainLazyModule = buildMainLazyModule,
) {
  const builds = await Promise.allSettled(
    modules.map((module) => buildModule(module, outDir, options)),
  )
  const failed = builds.find((build) => build.status === 'rejected')
  if (failed !== undefined) throw failed.reason
}

/**
 * Emits the main bundle's lazy modules (`MAIN_LAZY_MODULES`) beside it after every main build, with
 * the main build's `define` and aliases, and resolves the specifiers a lazy module `replaces` to
 * its loader. Builds that do not emit the app's `index.js` get no lazy modules.
 */
export function mainLazyModulesPlugin(modules: readonly MainLazyModule[] = MAIN_LAZY_MODULES) {
  let outDir = ''
  let define: NonNullable<UserConfig['define']> = {}
  let alias: NonNullable<NonNullable<UserConfig['resolve']>['alias']> = []
  return {
    name: 'openwaggle:main-lazy-modules',
    apply: 'build',
    resolveId: {
      // Before Vite's resolver, which would find the package and bundle it.
      order: 'pre',
      handler(source, importer) {
        return (
          mainBundleLoaderOf(source, modules) ??
          lazyModuleStandIns.loaderStandInFileOf(source, importer, modules)
        )
      },
    },
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir)
      define = config.define ?? {}
      alias = config.resolve.alias
    },
    buildStart() {
      for (const file of lazyModuleWatchFiles(modules)) this.addWatchFile(file)
    },
    async writeBundle(_options, bundle) {
      if (!emitsMainLazyModules(Object.keys(bundle))) return
      await buildMainLazyModules(modules, outDir, { define, alias })
    },
  } satisfies Plugin
}
