import path from 'node:path'
import type { Plugin } from 'vite'
import { PI_PROVIDER_APIS_MODULE_FILE_NAME } from '../../src/main/utils/main-lazy-module-file-names'
import {
  PI_PROVIDER_APIS_PEER_PACKAGES,
  piProviderApisPeerFile,
} from '../../src/main/adapters/pi/provider-apis/pi-provider-apis-module-file'
import { comparablePath } from './comparable-path'
import { distFileOf } from './pi-interactive-lazy-module'
import {
  isPiAiModuleOutsideDist,
  PI_PROVIDER_APIS_DIST,
  PI_PROVIDER_APIS_PLAN,
  PI_PROVIDER_APIS_SOURCE,
} from './pi-provider-apis-lazy-module'
import type { PiProviderApisPlan } from './pi-provider-apis-plan'

/**
 * The main build's side of the Pi provider APIs lazy module (pi-provider-apis-lazy-module.ts): what
 * it changes in pi-ai's modules so the provider APIs are read from the emitted file on first use.
 */

const MAIN_BUNDLE_MODULE = path.join(PI_PROVIDER_APIS_SOURCE, 'pi-provider-apis-main-bundle.ts')
const LOADER_MODULE = path.join(PI_PROVIDER_APIS_SOURCE, 'pi-provider-apis-module.ts')
const MAIN_BUNDLE_ID = '\0openwaggle-pi-provider-apis-main-bundle'
const API_PREFIX = '\0openwaggle-pi-provider-api:'
/** An import of a package as one of pi-ai's own modules would resolve it. */
const PI_AI_IMPORT_PREFIX = 'openwaggle-pi-ai-import:'
const INDEX = 'index.js'
const MAIN_BUNDLE_STEP = 'pi-provider-apis-main-bundle.ts'

/**
 * The module that takes the place of pi-provider-apis-main-bundle.ts in the main build: each module
 * the emitted file reads from the main bundle. Each is required when the file first imports it,
 * not when this module loads: `require` runs a module of the bundle where it is called, which a
 * static import of it here would do at startup.
 */
export function mainBundleSource(plan: PiProviderApisPlan, dist: string) {
  const peers = [
    ...plan.shared.map((file) => [
      piProviderApisPeerFile(file),
      comparablePath(path.join(dist, file)),
    ]),
    ...PI_PROVIDER_APIS_PEER_PACKAGES.map((name) => [name, `${PI_AI_IMPORT_PREFIX}${name}`]),
  ]
  return `export const PI_PROVIDER_APIS_PEERS = {\n${peers
    .map(
      ([name, request]) =>
        `  ${JSON.stringify(name)}: () => require(${JSON.stringify(request)}),\n`,
    )
    .join('')}};\n`
}

/**
 * The CommonJS module an `import()` of the API `file` by pi-ai's `.lazy.js` module resolves to:
 * the API's exports, read from the emitted file. Rolldown evaluates it on that `import()`, not at
 * startup, and only once, so a failed load must not throw here (`piProviderApiExports`).
 */
export function apiStandInSource(file: string) {
  return `module.exports = require(${JSON.stringify(comparablePath(LOADER_MODULE))}).piProviderApiExports(${JSON.stringify(file)});\n`
}

/**
 * The plugin of the main build: each `import()` of a provider API by pi-ai's `.lazy.js` modules
 * resolves to `apiStandInSource`, and pi-provider-apis-main-bundle.ts is the module
 * `mainBundleSource` writes. It fails the build when the main bundle imports a module the emitted
 * file holds, which would then be in a process twice, or when it changed only part of what the
 * file needs.
 */
export function piProviderApisMainPlugin(
  plan: PiProviderApisPlan = PI_PROVIDER_APIS_PLAN,
  dist: string = PI_PROVIDER_APIS_DIST,
) {
  const owned = new Set(plan.owned)
  const apiImports = new Set(plan.apiImports.map(({ importer, file }) => `${importer}\n${file}`))
  const apiImporters = new Set(plan.apiImports.map(({ importer }) => importer))
  const index = comparablePath(path.join(dist, INDEX))
  const steps = [MAIN_BUNDLE_STEP, ...plan.apis]
  // Kept across the rebuilds of a watch, which resolve again only the modules that changed.
  const done = new Set<string>()
  return {
    name: 'openwaggle:pi-provider-apis-main',
    apply: 'build',
    enforce: 'pre',
    resolveId: {
      order: 'pre',
      async handler(source, importer, options) {
        if (source.startsWith(PI_AI_IMPORT_PREFIX)) {
          // As an import statement of pi-ai's, not as the `require` call that asks.
          return this.resolve(source.slice(PI_AI_IMPORT_PREFIX.length), index, {
            ...options,
            kind: 'import-statement',
            skipSelf: true,
          })
        }
        if (importer === undefined) return null
        const importerFile = distFileOf(dist, importer)
        const isApiImporter = importerFile !== null && apiImporters.has(importerFile)
        if (!isApiImporter && !source.endsWith('/pi-provider-apis-main-bundle')) return null
        const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
        if (resolved === null) return null
        if (!isApiImporter) {
          return comparablePath(resolved.id) === comparablePath(MAIN_BUNDLE_MODULE)
            ? MAIN_BUNDLE_ID
            : resolved
        }
        const file = distFileOf(dist, resolved.id)
        if (file === null || !apiImports.has(`${importerFile}\n${file}`)) return resolved
        done.add(file)
        return `${API_PREFIX}${file}`
      },
    },
    load(id) {
      if (id === MAIN_BUNDLE_ID) {
        done.add(MAIN_BUNDLE_STEP)
        return { code: mainBundleSource(plan, dist), moduleType: 'js' }
      }
      if (id.startsWith(API_PREFIX)) {
        return { code: apiStandInSource(id.slice(API_PREFIX.length)), moduleType: 'js' }
      }
      if (isPiAiModuleOutsideDist(dist, id)) {
        this.error(
          `The main bundle imports ${id}, a module of pi-ai's that is not under ${dist}, where the ` +
            `build read which modules ${PI_PROVIDER_APIS_MODULE_FILE_NAME} owns.`,
        )
      }
      const file = distFileOf(dist, id)
      if (file !== null && owned.has(file)) {
        this.error(
          `The main bundle imports pi-ai's ${file}, which ${PI_PROVIDER_APIS_MODULE_FILE_NAME} ` +
            'holds: a process would have it twice. Import the API through its .lazy.js module.',
        )
      }
      return null
    },
    buildEnd(error) {
      const missing = steps.filter((step) => !done.has(step))
      if (error !== undefined || missing.length === 0 || missing.length === steps.length) return
      // They belong together: an API import that reads the file with no modules handed over, or
      // an API pi-ai still bundles, builds, and fails only on that provider's first request.
      this.error(
        `The main build changed only part of pi-ai for ${PI_PROVIDER_APIS_MODULE_FILE_NAME}: it ` +
          `did not reach ${missing.join(', ')} (scripts/vite/pi-provider-apis-main-plugin.ts).`,
      )
    },
  } satisfies Plugin
}
