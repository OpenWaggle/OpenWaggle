import path from 'node:path'
import { parseSync, type Plugin } from 'vite'
import { PI_INTERACTIVE_MODULE_FILE_NAME } from '../../src/main/utils/main-lazy-module-file-names'
import {
  PI_INTERACTIVE_PEER_PACKAGES,
  piInteractivePeerFile,
} from '../../src/main/adapters/pi/interactive/pi-interactive-module-file'
import { comparablePath } from './comparable-path'
import {
  distFileOf,
  isPiModuleOutsideDist,
  PI_INTERACTIVE_DIST,
  PI_INTERACTIVE_PLAN,
  PI_INTERACTIVE_SOURCE,
} from './pi-interactive-lazy-module'
import { moduleRequests, type PiInteractivePlan } from './pi-interactive-plan'

/**
 * The main build's side of the Pi interactive lazy module (pi-interactive-lazy-module.ts): what it
 * changes in Pi's modules so the terminal UI's are read from the emitted file on first use.
 */

const MAIN_BUNDLE_MODULE = path.join(PI_INTERACTIVE_SOURCE, 'pi-interactive-main-bundle.ts')
const PI_CODING_AGENT_MODULE = path.join(PI_INTERACTIVE_SOURCE, 'pi-coding-agent-module.ts')
const MAIN_BUNDLE_ID = '\0openwaggle-pi-interactive-main-bundle'
/** An import of a package as one of Pi's own modules would resolve it. */
const PI_IMPORT_PREFIX = 'openwaggle-pi-import:'

const INDEX = 'index.js'
const VIRTUAL_MODULES = 'core/extensions/virtual-modules.js'
const INDEX_FROM_VIRTUAL_MODULES = '../../index.js'
const MAIN_BUNDLE_STEP = 'pi-interactive-main-bundle.ts'
/** What the main build changes: Pi's index, Pi's list of extension modules, and OpenWaggle's own. */
const MAIN_BUILD_STEPS = [INDEX, VIRTUAL_MODULES, MAIN_BUNDLE_STEP]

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
        'replaces that import (scripts/vite/pi-interactive-main-plugin.ts).',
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
  dist: string = PI_INTERACTIVE_DIST,
) {
  const owned = new Set(plan.owned)
  const index = comparablePath(path.join(dist, INDEX))
  // Kept across the rebuilds of a watch, which read again only the modules that changed.
  const done = new Set<string>()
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
      if (id === MAIN_BUNDLE_ID) {
        done.add(MAIN_BUNDLE_STEP)
        return { code: mainBundleSource(plan, dist), moduleType: 'js' }
      }
      if (isPiModuleOutsideDist(dist, id)) {
        this.error(
          `The main bundle imports ${id}, a module of Pi's that is not under ${dist}, where the ` +
            `build read which modules ${PI_INTERACTIVE_MODULE_FILE_NAME} owns.`,
        )
      }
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
      if (file !== INDEX && file !== VIRTUAL_MODULES) return null
      done.add(file)
      return {
        code: file === INDEX ? withoutRootExports(code) : withPiCodingAgentModule(code),
        map: null,
      }
    },
    buildEnd(error) {
      const missing = MAIN_BUILD_STEPS.filter((step) => !done.has(step))
      if (
        error !== undefined ||
        missing.length === 0 ||
        missing.length === MAIN_BUILD_STEPS.length
      ) {
        return
      }
      // The three belong together: an index that lost the names with nothing that reads them from
      // the file, or the reverse, builds, and fails only where an extension reads one.
      this.error(
        `The main build changed only part of Pi for ${PI_INTERACTIVE_MODULE_FILE_NAME}: it did ` +
          `not reach ${missing.join(' or ')} (scripts/vite/pi-interactive-main-plugin.ts).`,
      )
    },
  } satisfies Plugin
}
