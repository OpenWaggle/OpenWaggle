import { readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { parseSync, type Plugin } from 'vite'
import {
  PI_INTERACTIVE_MODULE_FILE_NAME,
  PI_INTERACTIVE_PEER_PACKAGES,
  piInteractivePeerFile,
} from '../../src/main/adapters/pi/interactive/pi-interactive-module-file'
import type { MainLazyModule } from './main-lazy-modules'
import { NODE_BUILTIN_MODULES } from './node-builtins'
import { moduleRequests, type PiInteractivePlan, piInteractivePlan } from './pi-interactive-plan'

/**
 * Pi's terminal UI and CLI as a main lazy module (`MainLazyModule` in main-lazy-modules.ts): the
 * modules of pi-coding-agent that only its index's re-exports of `main`, the run modes and the UI
 * components reach (scripts/vite/pi-interactive-plan.ts). Unlike the other lazy modules it is cut
 * out of a package the main bundle keeps, so the line runs between Pi's own modules:
 *
 * - The main build removes those re-exports from Pi's index, and hands the extensions Pi loads an
 *   index that reads them from the emitted file on first use (`piInteractiveMainPlugin`).
 * - The module's build bundles only the modules the plan gives it. Its imports of every other
 *   module of Pi, and of the packages the main bundle holds, resolve to a stand-in that reads the
 *   module from the main bundle (`piInteractiveModulePlugin`), so a process has one of each.
 */

const SOURCE = path.resolve('src/main/adapters/pi/interactive')
const SLOT = path.join(SOURCE, 'pi-interactive-module-peers.ts')
const SLOT_EXPORT = 'piInteractivePeer'
const MAIN_BUNDLE_MODULE = path.join(SOURCE, 'pi-interactive-main-bundle.ts')
const PI_CODING_AGENT_MODULE = path.join(SOURCE, 'pi-coding-agent-module.ts')

/** The package only Pi's terminal UI imports (its Mermaid renderer): the emitted file bundles it. */
export const PI_INTERACTIVE_OWNED_PACKAGES = ['lovely-mermaid']

const ROOTS_SPECIFIER = 'openwaggle:pi-interactive-roots'
const ROOTS_ID = '\0openwaggle-pi-interactive-roots'
const ROOT_EXPORTS_ID = '\0openwaggle-pi-interactive-root-exports'
const PEER_FILE_PREFIX = '\0openwaggle-pi-interactive-peer:'
const MAIN_BUNDLE_ID = '\0openwaggle-pi-interactive-main-bundle'
/** An import of a package as one of Pi's own modules would resolve it. */
const PI_IMPORT_PREFIX = 'openwaggle-pi-import:'

const INDEX = 'index.js'
const VIRTUAL_MODULES = 'core/extensions/virtual-modules.js'
const INDEX_FROM_VIRTUAL_MODULES = '../../index.js'

/** Pi's dist directory, where the build finds its modules (bun installs the package as a link). */
export function piDistDirectory() {
  const manifest = realpathSync(
    path.resolve('node_modules/@earendil-works/pi-coding-agent/package.json'),
  )
  return path.join(path.dirname(manifest), 'dist')
}

/** An absolute path as text that is the same on every OS, as Vite writes a module id. */
function comparablePath(file: string) {
  return path.posix.normalize(file.replaceAll('\\', '/'))
}

/** The path of the module `id` inside `dist`, or null for a module from anywhere else. */
export function distFileOf(dist: string, id: string) {
  const directory = `${comparablePath(dist)}/`
  const file = comparablePath(id.replace(/[?#].*$/u, ''))
  return file.startsWith(directory) ? file.slice(directory.length) : null
}

function isNodeBuiltin(request: string) {
  return request.startsWith('node:') || NODE_BUILTIN_MODULES.includes(request)
}

/**
 * The packages the plan's modules import that are neither a peer nor owned by the module. The
 * build cannot tell which side such a package belongs on: bundled into the file it would be in a
 * process twice if the main bundle holds it too.
 */
export function unplacedPackages(plan: PiInteractivePlan) {
  const placed = new Set<string>([
    ...PI_INTERACTIVE_PEER_PACKAGES,
    ...PI_INTERACTIVE_OWNED_PACKAGES,
  ])
  return plan.imported.filter((request) => !isNodeBuiltin(request) && !placed.has(request))
}

function readPlan(dist: string) {
  const plan = piInteractivePlan((file) => readFileSync(path.join(dist, file), 'utf8'))
  const unplaced = unplacedPackages(plan)
  if (unplaced.length > 0) {
    throw new Error(
      `Pi's terminal UI imports ${unplaced.join(', ')}, which the Pi interactive module does not ` +
        'place: list a package the main bundle holds in PI_INTERACTIVE_PEER_PACKAGES, and one ' +
        'only the terminal UI imports in PI_INTERACTIVE_OWNED_PACKAGES.',
    )
  }
  return plan
}

/** The index's re-exports of the terminal UI's modules, importing each by its full path. */
export function rootExportsSource(plan: PiInteractivePlan, dist: string) {
  return plan.rootExports
    .map(
      (root) =>
        `export { ${root.names.join(', ')} } from ${JSON.stringify(comparablePath(path.join(dist, root.file)))};\n`,
    )
    .join('')
}

/** What the emitted file's entry imports: a function that requires those re-exports when called. */
function rootsSource() {
  return `exports.piInteractiveRoots = function piInteractiveRoots() {\n  return require(${JSON.stringify(ROOT_EXPORTS_ID)});\n};\n`
}

/** The CommonJS body of the stand-in for one module the main bundle hands over. */
export function peerSource(name: string) {
  return `module.exports = require(${JSON.stringify(comparablePath(SLOT))}).${SLOT_EXPORT}(${JSON.stringify(name)});\n`
}

/**
 * The plugin of the module's own build. An import that resolves to a module of Pi the plan leaves
 * in the main bundle resolves to a stand-in for it instead; `PI_INTERACTIVE_PEER_PACKAGES` are
 * stand-ins the same way (the module's `peers`).
 */
export function piInteractiveModulePlugin(plan: PiInteractivePlan, dist: string) {
  const owned = new Set(plan.owned)
  return {
    name: 'openwaggle:pi-interactive-module',
    enforce: 'pre',
    resolveId: {
      order: 'pre',
      async handler(source, importer, options) {
        if (source === ROOTS_SPECIFIER) return ROOTS_ID
        if (source === ROOT_EXPORTS_ID) return ROOT_EXPORTS_ID
        if (importer === undefined) return null
        const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
        if (resolved === null) return null
        const file = distFileOf(dist, resolved.id)
        return file === null || owned.has(file) ? resolved : `${PEER_FILE_PREFIX}${file}`
      },
    },
    load(id) {
      if (id === ROOTS_ID) return { code: rootsSource(), moduleType: 'js' }
      if (id === ROOT_EXPORTS_ID) return { code: rootExportsSource(plan, dist), moduleType: 'js' }
      if (!id.startsWith(PEER_FILE_PREFIX)) return null
      return {
        code: peerSource(piInteractivePeerFile(id.slice(PEER_FILE_PREFIX.length))),
        moduleType: 'js',
      }
    },
  } satisfies Plugin
}

/**
 * The module that takes the place of pi-interactive-main-bundle.ts in the main build: each module
 * the emitted file reads from the main bundle, and the names Pi's index no longer exports. Each
 * module is required when the file first imports it, not when this module loads: `require` runs a
 * module of the bundle where it is called, which a static import of it here would do at startup.
 */
export function mainBundleSource(plan: PiInteractivePlan, dist: string) {
  const peers = [
    ...plan.shared.map((file) => [
      piInteractivePeerFile(file),
      comparablePath(path.join(dist, file)),
    ]),
    ...PI_INTERACTIVE_PEER_PACKAGES.map((name) => [name, `${PI_IMPORT_PREFIX}${name}`]),
  ]
  const names = plan.rootExports.flatMap((root) => root.names)
  return (
    `export const PI_INTERACTIVE_PEERS = {\n${peers
      .map(
        ([name, request]) =>
          `  ${JSON.stringify(name)}: () => require(${JSON.stringify(request)}),\n`,
      )
      .join('')}};\n` + `export const PI_INTERACTIVE_EXPORTS = ${JSON.stringify(names)};\n`
  )
}

/** Pi's index without its re-exports of the terminal UI's modules, every other character in place. */
export function withoutRootExports(source: string) {
  const { rootExports } = moduleRequests(INDEX, source)
  let code = source
  for (const { start, end } of rootExports) {
    code =
      code.slice(0, start) + code.slice(start, end).replaceAll(/[^\n]/gu, ' ') + code.slice(end)
  }
  return code
}

/**
 * Pi's list of the modules it hands an extension, with OpenWaggle's pi-coding-agent module
 * (pi-coding-agent-module.ts) in place of its namespace import of the index, which no longer holds
 * the terminal UI's exports.
 */
export function withPiCodingAgentModule(source: string) {
  const { module } = parseSync(VIRTUAL_MODULES, source, { sourceType: 'module' })
  const imports = module.staticImports.filter(
    (statement) => statement.moduleRequest.value === INDEX_FROM_VIRTUAL_MODULES,
  )
  const [statement] = imports
  const [entry] = statement?.entries ?? []
  if (
    statement === undefined ||
    imports.length !== 1 ||
    statement.entries.length !== 1 ||
    entry?.importName.kind !== 'NamespaceObject'
  ) {
    throw new Error(
      `Pi's ${VIRTUAL_MODULES} no longer imports its index as one namespace: the main build ` +
        'replaces that import (scripts/vite/pi-interactive-lazy-module.ts).',
    )
  }
  return (
    source.slice(0, statement.start) +
    `import { piCodingAgentModule as ${entry.localName.value} } from ${JSON.stringify(comparablePath(PI_CODING_AGENT_MODULE))};` +
    source.slice(statement.end)
  )
}

/**
 * The plugin of the main build: Pi's index loses its re-exports of the terminal UI's modules, Pi
 * hands extensions OpenWaggle's pi-coding-agent module instead of that index, and
 * pi-interactive-main-bundle.ts is the module `mainBundleSource` writes. It fails the build when
 * the main bundle imports a module the emitted file holds, which would then be in a process twice.
 */
export function piInteractiveMainPlugin(
  plan: PiInteractivePlan = PI_INTERACTIVE_PLAN,
  dist: string = PI_DIST,
) {
  const owned = new Set(plan.owned)
  const index = comparablePath(path.join(dist, INDEX))
  return {
    name: 'openwaggle:pi-interactive-main',
    apply: 'build',
    enforce: 'pre',
    resolveId: {
      order: 'pre',
      async handler(source, importer, options) {
        if (source.startsWith(PI_IMPORT_PREFIX)) {
          // As an import statement of Pi's, not as the `require` call that asks: Pi's packages
          // export their modules to `import` only.
          return this.resolve(source.slice(PI_IMPORT_PREFIX.length), index, {
            ...options,
            kind: 'import-statement',
            skipSelf: true,
          })
        }
        if (importer === undefined || !source.endsWith('/pi-interactive-main-bundle')) return null
        const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
        if (resolved === null) return null
        return comparablePath(resolved.id) === comparablePath(MAIN_BUNDLE_MODULE)
          ? MAIN_BUNDLE_ID
          : resolved
      },
    },
    load(id) {
      if (id === MAIN_BUNDLE_ID) return { code: mainBundleSource(plan, dist), moduleType: 'js' }
      const file = distFileOf(dist, id)
      if (file !== null && owned.has(file)) {
        this.error(
          `The main bundle imports Pi's ${file}, which ${PI_INTERACTIVE_MODULE_FILE_NAME} holds: a ` +
            'process would have it twice. Read it through pi-coding-agent-module.ts.',
        )
      }
      return null
    },
    transform(code, id) {
      const file = distFileOf(dist, id)
      if (file === INDEX) return { code: withoutRootExports(code), map: null }
      if (file === VIRTUAL_MODULES) return { code: withPiCodingAgentModule(code), map: null }
      return null
    },
  } satisfies Plugin
}

const PI_DIST = piDistDirectory()
export const PI_INTERACTIVE_PLAN = readPlan(PI_DIST)

export const PI_INTERACTIVE_LAZY_MODULE: MainLazyModule = {
  entry: path.join(SOURCE, 'pi-interactive-module-entry.ts'),
  fileName: PI_INTERACTIVE_MODULE_FILE_NAME,
  // Only Node built-ins, which Pi's modules require where they use them.
  external: [],
  peers: { packages: PI_INTERACTIVE_PEER_PACKAGES, slot: SLOT, slotExport: SLOT_EXPORT },
  owns: PI_INTERACTIVE_OWNED_PACKAGES,
  ownsFiles: {
    package: '@earendil-works/pi-coding-agent',
    files: PI_INTERACTIVE_PLAN.owned.map((file) => `dist/${file}`),
  },
  plugins: [piInteractiveModulePlugin(PI_INTERACTIVE_PLAN, PI_DIST)],
}
