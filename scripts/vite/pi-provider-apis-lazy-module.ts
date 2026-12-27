import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import type { Plugin } from 'vite'
import { PI_PROVIDER_APIS_MODULE_FILE_NAME } from '../../src/main/utils/main-lazy-module-file-names'
import {
  PI_PROVIDER_APIS_PEER_PACKAGES,
  PI_PROVIDER_APIS_SDK_IMPORTS,
  piProviderApisPeerFile,
} from '../../src/main/adapters/pi/provider-apis/pi-provider-apis-module-file'
import { comparablePath } from './comparable-path'
import type { MainLazyModule } from './main-lazy-modules'
import { NODE_BUILTIN_MODULES } from './node-builtins'
import { distFileOf } from './pi-interactive-lazy-module'
import {
  parsePiAiManifest,
  piAiEntryModules,
  piAiSpecifiersIn,
  type PiProviderApisPlan,
  piProviderApisPlan,
} from './pi-provider-apis-plan'

/**
 * Pi's provider APIs as a main lazy module (`MainLazyModule` in main-lazy-modules.ts): the modules
 * of pi-ai that only its `.lazy.js` modules' `import()` of an API reach
 * (scripts/vite/pi-provider-apis-plan.ts). Like the Pi interactive module, it is cut out of a
 * package the main bundle keeps, so the line runs between pi-ai's own modules:
 *
 * - The main build resolves each of those imports to a stand-in that loads the API from the
 *   emitted file (`piProviderApisMainPlugin`, pi-provider-apis-main-plugin.ts).
 * - The module's build bundles only the modules the plan gives it. Its imports of every other
 *   module of pi-ai, and of the provider SDKs, resolve to a stand-in that reads the module from the
 *   main bundle (`piProviderApisModulePlugin`), so a process has one of each.
 */

/** OpenWaggle's side of the module: its entry, its loader and what the main bundle hands it. */
export const PI_PROVIDER_APIS_SOURCE = path.resolve('src/main/adapters/pi/provider-apis')
const SLOT = path.join(PI_PROVIDER_APIS_SOURCE, 'pi-provider-apis-module-peers.ts')
const SLOT_EXPORT = 'piProviderApisPeer'

const APIS_SPECIFIER = 'openwaggle:pi-provider-apis'
const APIS_ID = '\0openwaggle-pi-provider-apis'
const PEER_FILE_PREFIX = '\0openwaggle-pi-provider-apis-peer:'
const SDK_PREFIX = '\0openwaggle-pi-provider-apis-sdk:'
const DEFAULT_EXPORT = 'default'

const PI_SCOPE = '@earendil-works'
const PI_AI = 'pi-ai'
const NODE_MODULES_DIRECTORY = '/node_modules/'
const PI_AI_PACKAGE_DIRECTORY = `${NODE_MODULES_DIRECTORY}${PI_SCOPE}/${PI_AI}/`

/** pi-ai's package directory, as the app resolves it (bun installs the package as a link). */
function piAiPackageDirectory() {
  return path.dirname(realpathSync(path.resolve(`node_modules/${PI_SCOPE}/${PI_AI}/package.json`)))
}

/**
 * Whether `id` is a module of pi-ai's that is not under the `dist` the plan was read from. Neither
 * build can place such a module, so each fails on one: bundled as it is, a module of pi-ai's would
 * be in a process twice.
 */
export function isPiAiModuleOutsideDist(dist: string, id: string) {
  const file = comparablePath(id)
  // The last package directory on the path: a dependency installed inside pi-ai's is not its module.
  const packageDirectory = file.lastIndexOf(NODE_MODULES_DIRECTORY)
  return file.startsWith(PI_AI_PACKAGE_DIRECTORY, packageDirectory) && distFileOf(dist, id) === null
}

function isNodeBuiltin(request: string) {
  return request.startsWith('node:') || NODE_BUILTIN_MODULES.includes(request)
}

/**
 * The packages the plan's modules import that the main bundle does not hand over. Bundled into the
 * file, such a package would be in a process twice if the main bundle holds it too.
 */
export function unplacedProviderApiPackages(plan: PiProviderApisPlan) {
  const placed = new Set<string>(PI_PROVIDER_APIS_PEER_PACKAGES)
  return plan.imported.filter((request) => !isNodeBuiltin(request) && !placed.has(request))
}

function javascriptFilesUnder(directory: string) {
  const none: string[] = []
  if (!existsSync(directory)) return none
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.js'))
    .map((entry) => path.join(entry.parentPath, entry.name))
}

/**
 * The other Pi packages: those the app installs, and those installed beside pi-coding-agent, which
 * is where its own imports of pi-ai resolve.
 */
function otherPiPackageDirectories() {
  const scopes = [
    path.resolve('node_modules', PI_SCOPE),
    path.dirname(
      path.dirname(
        realpathSync(path.resolve(`node_modules/${PI_SCOPE}/pi-coding-agent/package.json`)),
      ),
    ),
  ]
  const piAi = piAiPackageDirectory()
  const directories = new Set<string>()
  for (const scope of scopes) {
    for (const name of readdirSync(scope)) {
      const directory = realpathSync(path.join(scope, name))
      if (name === PI_AI) {
        if (directory !== piAi) {
          throw new Error(
            `Pi installs pi-ai at ${directory}, not where the app resolves it (${piAi}); the Pi ` +
              'provider APIs plan reads only one (scripts/vite/pi-provider-apis-lazy-module.ts).',
          )
        }
        continue
      }
      directories.add(directory)
    }
  }
  return [...directories]
}

/** Every import of pi-ai by specifier in the other Pi packages' built modules. */
function piAiSpecifiersOfOtherPiPackages() {
  const specifiers = new Set<string>()
  for (const directory of otherPiPackageDirectories()) {
    for (const file of javascriptFilesUnder(path.join(directory, 'dist'))) {
      for (const specifier of piAiSpecifiersIn(readFileSync(file, 'utf8'))) {
        specifiers.add(specifier)
      }
    }
  }
  return [...specifiers].toSorted()
}

function readPlan(directory: string) {
  const dist = path.join(directory, 'dist')
  const manifest = parsePiAiManifest(readFileSync(path.join(directory, 'package.json'), 'utf8'))
  const roots = piAiEntryModules(manifest, piAiSpecifiersOfOtherPiPackages())
  const modules = javascriptFilesUnder(dist).map((file) => distFileOf(dist, file) ?? file)
  const plan = piProviderApisPlan(
    (file) => readFileSync(path.join(dist, file), 'utf8'),
    roots,
    modules,
  )
  const unplaced = unplacedProviderApiPackages(plan)
  if (unplaced.length > 0) {
    throw new Error(
      `Pi's provider APIs import ${unplaced.join(', ')}, which the Pi provider APIs module does ` +
        'not place: list a package the main bundle holds in PI_PROVIDER_APIS_PEER_PACKAGES.',
    )
  }
  return plan
}

/** What the emitted file's entry imports: a function per API that requires it when called. */
export function apisSource(plan: PiProviderApisPlan, dist: string) {
  return `exports.piProviderApis = {\n${plan.apis
    .map(
      (file) =>
        `  ${JSON.stringify(file)}: () => require(${JSON.stringify(comparablePath(path.join(dist, file)))}),\n`,
    )
    .join('')}};\n`
}

/** The CommonJS body of the stand-in for one module the main bundle hands over. */
export function peerSource(name: string) {
  return `module.exports = require(${JSON.stringify(comparablePath(SLOT))}).${SLOT_EXPORT}(${JSON.stringify(name)});\n`
}

/**
 * The ES module body of the stand-in for one provider SDK: each name Pi imports from it, read from
 * the main bundle's stand-in. pi-ai's modules are ES modules of a `"type": "module"` package, so
 * Rolldown hands their default import of a CommonJS stand-in its whole `module.exports`, as Node
 * does, not the SDK's default export: `new OpenAI()` would construct the namespace.
 */
export function sdkPeerSource(name: string, imports: readonly string[]) {
  const exports = imports.map((imported) =>
    imported === DEFAULT_EXPORT
      ? `export default sdk.default;\n`
      : `export const ${imported} = sdk.${imported};\n`,
  )
  return (
    `import { ${SLOT_EXPORT} } from ${JSON.stringify(comparablePath(SLOT))};\n` +
    `const sdk = ${SLOT_EXPORT}(${JSON.stringify(name)});\n${exports.join('')}`
  )
}

/**
 * The plugin of the module's own build. An import that resolves to a module of pi-ai the plan
 * leaves in the main bundle resolves to a stand-in for it instead, and an import of a provider SDK
 * to `sdkPeerSource`. The SDKs are the module's `peers` too, so its build fails if it bundles a
 * module of one.
 */
export function piProviderApisModulePlugin(plan: PiProviderApisPlan, dist: string) {
  const owned = new Set(plan.owned)
  return {
    name: 'openwaggle:pi-provider-apis-module',
    enforce: 'pre',
    resolveId: {
      order: 'pre',
      async handler(source, importer, options) {
        if (source === APIS_SPECIFIER) return APIS_ID
        if (Object.hasOwn(PI_PROVIDER_APIS_SDK_IMPORTS, source)) return `${SDK_PREFIX}${source}`
        if (importer === undefined) return null
        const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
        if (resolved === null) return null
        if (isPiAiModuleOutsideDist(dist, resolved.id)) {
          this.error(
            `${PI_PROVIDER_APIS_MODULE_FILE_NAME} imports ${resolved.id}, a module of pi-ai's that ` +
              `is not under ${dist}, where the build read which modules the file owns.`,
          )
        }
        const file = distFileOf(dist, resolved.id)
        return file === null || owned.has(file) ? resolved : `${PEER_FILE_PREFIX}${file}`
      },
    },
    load(id) {
      if (id === APIS_ID) return { code: apisSource(plan, dist), moduleType: 'js' }
      if (id.startsWith(SDK_PREFIX)) {
        const name = id.slice(SDK_PREFIX.length)
        return {
          code: sdkPeerSource(name, PI_PROVIDER_APIS_SDK_IMPORTS[name] ?? []),
          moduleType: 'js',
        }
      }
      if (!id.startsWith(PEER_FILE_PREFIX)) return null
      return {
        code: peerSource(piProviderApisPeerFile(id.slice(PEER_FILE_PREFIX.length))),
        moduleType: 'js',
      }
    },
  } satisfies Plugin
}

export const PI_PROVIDER_APIS_DIST = path.join(piAiPackageDirectory(), 'dist')
export const PI_PROVIDER_APIS_PLAN = readPlan(piAiPackageDirectory())

export const PI_PROVIDER_APIS_LAZY_MODULE: MainLazyModule = {
  entry: path.join(PI_PROVIDER_APIS_SOURCE, 'pi-provider-apis-module-entry.ts'),
  fileName: PI_PROVIDER_APIS_MODULE_FILE_NAME,
  // Only Node built-ins, which pi-ai's modules require where they use them.
  external: [],
  peers: { packages: PI_PROVIDER_APIS_PEER_PACKAGES, slot: SLOT, slotExport: SLOT_EXPORT },
  owns: [],
  ownsFiles: {
    package: `${PI_SCOPE}/${PI_AI}`,
    files: PI_PROVIDER_APIS_PLAN.owned.map((file) => `dist/${file}`),
  },
  plugins: [piProviderApisModulePlugin(PI_PROVIDER_APIS_PLAN, PI_PROVIDER_APIS_DIST)],
}
