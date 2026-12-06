import { readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import type { Plugin } from 'vite'
import {
  PI_INTERACTIVE_MODULE_FILE_NAME,
  PI_INTERACTIVE_PEER_PACKAGES,
  piInteractivePeerFile,
} from '../../src/main/adapters/pi/interactive/pi-interactive-module-file'
import type { MainLazyModule } from './main-lazy-modules'
import { NODE_BUILTIN_MODULES } from './node-builtins'
import { type PiInteractivePlan, piInteractivePlan } from './pi-interactive-plan'

/**
 * Pi's terminal UI and CLI as a main lazy module (`MainLazyModule` in main-lazy-modules.ts): the
 * modules of pi-coding-agent that only its index's re-exports of `main`, the run modes and the UI
 * components reach (scripts/vite/pi-interactive-plan.ts). Unlike the other lazy modules it is cut
 * out of a package the main bundle keeps, so the line runs between Pi's own modules:
 *
 * - The main build removes those re-exports from Pi's index, and hands the extensions Pi loads an
 *   index that reads them from the emitted file on first use (`piInteractiveMainPlugin`,
 *   pi-interactive-main-plugin.ts).
 * - The module's build bundles only the modules the plan gives it. Its imports of every other
 *   module of Pi, and of the packages the main bundle holds, resolve to a stand-in that reads the
 *   module from the main bundle (`piInteractiveModulePlugin`), so a process has one of each.
 */

/** OpenWaggle's side of the module: its entry, its loader and what the main bundle hands it. */
export const PI_INTERACTIVE_SOURCE = path.resolve('src/main/adapters/pi/interactive')
const SLOT = path.join(PI_INTERACTIVE_SOURCE, 'pi-interactive-module-peers.ts')
const SLOT_EXPORT = 'piInteractivePeer'

/** The package only Pi's terminal UI imports (its Mermaid renderer): the emitted file bundles it. */
export const PI_INTERACTIVE_OWNED_PACKAGES = ['lovely-mermaid']

const ROOTS_SPECIFIER = 'openwaggle:pi-interactive-roots'
const ROOTS_ID = '\0openwaggle-pi-interactive-roots'
const ROOT_EXPORTS_ID = '\0openwaggle-pi-interactive-root-exports'
const PEER_FILE_PREFIX = '\0openwaggle-pi-interactive-peer:'

/** Pi's dist directory, where the build finds its modules (bun installs the package as a link). */
export function piDistDirectory() {
  const manifest = realpathSync(
    path.resolve('node_modules/@earendil-works/pi-coding-agent/package.json'),
  )
  return path.join(path.dirname(manifest), 'dist')
}

/** An absolute path as text that is the same on every OS, as Vite writes a module id. */
export function comparablePath(file: string) {
  return path.posix.normalize(file.replaceAll('\\', '/'))
}

/**
 * The path of the module `id` inside `dist`, or null for a module from anywhere else. A query on
 * the id is dropped only after the directory matched: a checkout's own path may hold `#` or `?`.
 */
export function distFileOf(dist: string, id: string) {
  const directory = `${comparablePath(dist)}/`
  const file = comparablePath(id)
  return file.startsWith(directory) ? file.slice(directory.length).replace(/[?#].*$/u, '') : null
}

const NODE_MODULES_DIRECTORY = '/node_modules/'
const PI_PACKAGE_DIRECTORY = `${NODE_MODULES_DIRECTORY}@earendil-works/pi-coding-agent/`

/**
 * Whether `id` is a module of Pi's that is not under the `dist` the plan was read from. Neither
 * build can place such a module, so each fails on one: bundled as it is, a module of Pi's would be
 * in a process twice, and Pi's index would keep the exports the main build removes.
 */
export function isPiModuleOutsideDist(dist: string, id: string) {
  const file = comparablePath(id)
  // The last package directory on the path: a dependency installed inside Pi's is not Pi's module.
  const packageDirectory = file.lastIndexOf(NODE_MODULES_DIRECTORY)
  return file.startsWith(PI_PACKAGE_DIRECTORY, packageDirectory) && distFileOf(dist, id) === null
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
        if (isPiModuleOutsideDist(dist, resolved.id)) {
          this.error(
            `${PI_INTERACTIVE_MODULE_FILE_NAME} imports ${resolved.id}, a module of Pi's that is ` +
              `not under ${dist}, where the build read which modules the file owns.`,
          )
        }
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

export const PI_INTERACTIVE_DIST = piDistDirectory()
export const PI_INTERACTIVE_PLAN = readPlan(PI_INTERACTIVE_DIST)

export const PI_INTERACTIVE_LAZY_MODULE: MainLazyModule = {
  entry: path.join(PI_INTERACTIVE_SOURCE, 'pi-interactive-module-entry.ts'),
  fileName: PI_INTERACTIVE_MODULE_FILE_NAME,
  // Only Node built-ins, which Pi's modules require where they use them.
  external: [],
  peers: { packages: PI_INTERACTIVE_PEER_PACKAGES, slot: SLOT, slotExport: SLOT_EXPORT },
  owns: PI_INTERACTIVE_OWNED_PACKAGES,
  ownsFiles: {
    package: '@earendil-works/pi-coding-agent',
    files: PI_INTERACTIVE_PLAN.owned.map((file) => `dist/${file}`),
  },
  plugins: [piInteractiveModulePlugin(PI_INTERACTIVE_PLAN, PI_INTERACTIVE_DIST)],
}
