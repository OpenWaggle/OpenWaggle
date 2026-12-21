import { parseJsonUnknown } from '@shared/schema'
import { dirnameJoinedNames } from './main-bundle-dirname-joins'
import { disallowedTopLevelRequires } from './main-bundle-requires'
import type { StartupProbeResult } from './main-bundle-startup-externals'
import { MAIN_LAZY_MODULES, type MainLazyModule, packageOfModule } from './vite/main-lazy-modules'

/** The main build's output, as `check:main-bundle` reads it from `out/main`. */
export interface MainLazyModuleBuild {
  /** Every file name directly in `out/main`. */
  readonly emitted: ReadonlySet<string>
  /** The main chunks (the chunk manifest): each one's file and the source modules it holds. */
  readonly chunks: readonly { readonly file: string; readonly modules: readonly string[] }[]
  readonly read: (file: string) => string
}

/** The lazy module files, for the checks every main file gets (source maps) and the budgets. */
export const MAIN_LAZY_MODULE_FILES = MAIN_LAZY_MODULES.map((module) => module.fileName)

/** The path of a module id under `node_modules` inside its package (`lib/core.js`). */
export function packageFileOfModule(id: string) {
  return /^.*node_modules\/(?:@[^/]+\/[^/]+|[^/@][^/]*)\/(?<file>.+)$/u.exec(
    id.replaceAll('\\', '/'),
  )?.groups?.file
}

/**
 * What `check:main-bundle` requires of the main bundle's lazy modules
 * (scripts/vite/main-lazy-modules.ts). Each is emitted. A main chunk loads it from
 * `path.join(__dirname, …)`, where the build put it. It requires nothing but Node built-ins when it
 * loads, so loading it costs only what the feature first uses. And no main chunk holds a module of
 * a package it owns, but the files it `shares` with the main bundle, nor one of the files it owns
 * of a package the main bundle keeps the rest of (`ownsFiles`): one import of the package from the
 * main bundle's own source would put all of it back into what every process reads at startup,
 * with every other gate green.
 */
export function mainLazyModuleFailures(build: MainLazyModuleBuild) {
  const loaded = new Set(
    build.chunks.flatMap((chunk) => [...dirnameJoinedNames(build.read(chunk.file))]),
  )
  return MAIN_LAZY_MODULES.flatMap((module) => {
    if (!build.emitted.has(module.fileName)) {
      return [`out/main/${module.fileName} is missing; the main build must emit it.`]
    }
    const failures: string[] = []
    if (!loaded.has(module.fileName)) {
      failures.push(
        `No main chunk loads ${module.fileName} from path.join(__dirname, …); the app would look for it ` +
          'somewhere the build did not put it.',
      )
    }
    const hoisted = disallowedTopLevelRequires(build.read(module.fileName), [])
    if (hoisted.length > 0) {
      failures.push(
        `out/main/${module.fileName} requires ${hoisted.join(', ')} at its top level; ` +
          'import them where they are used, so loading the module costs only what is used.',
      )
    }
    const owned = new Set(module.owns)
    const shared = new Set(module.shares ?? [])
    const ownedFiles = new Set(module.ownsFiles?.files)
    for (const chunk of build.chunks) {
      const [held] = chunk.modules.flatMap((id) => {
        const owner = packageOfModule(id)
        const file = packageFileOfModule(id) ?? id
        if (owner === null) return []
        const ownsPackage = owned.has(owner) && !shared.has(file)
        const ownsFile = owner === module.ownsFiles?.package && ownedFiles.has(file)
        return ownsPackage || ownsFile
          ? [{ id, owner: ownsFile ? `${owner}'s ${file}` : owner }]
          : []
      })
      if (held === undefined) continue
      failures.push(
        `out/main/${chunk.file} holds ${held.id}: ${held.owner} belongs in ${module.fileName}, ` +
          'so no process reads it at startup. Import it only through the lazy module.',
      )
    }
    return failures
  })
}

/** A module path from a source map or the chunk manifest, with no `../` that leads to the checkout. */
function checkoutModuleId(id: string) {
  return id.replaceAll('\\', '/').replace(/^(?:\.\.\/)+/u, '')
}

function sourceMapSources(map: string) {
  const parsed = parseJsonUnknown(map)
  if (typeof parsed !== 'object' || parsed === null || !('sources' in parsed)) return []
  const { sources } = parsed
  return Array.isArray(sources)
    ? sources.filter((source): source is string => typeof source === 'string')
    : []
}

/**
 * What `check:main-bundle` requires of a lazy module built from OpenWaggle's own source, one with
 * `peers.sources` (scripts/vite/main-lazy-modules.ts): it holds no module a main chunk holds, by
 * its source map. A module in both runs twice in a process, and a second copy of a module with
 * state (the Git mutation lock, its bounds, a logger) is a second lock no one else takes.
 */
export function sharedModuleCopyFailures(
  build: MainLazyModuleBuild,
  modules: readonly MainLazyModule[] = MAIN_LAZY_MODULES,
) {
  const held = new Set(
    build.chunks.flatMap((chunk) => chunk.modules.map((id) => checkoutModuleId(id))),
  )
  return modules.flatMap((module) => {
    if (module.peers?.sources === undefined || !build.emitted.has(module.fileName)) return []
    const copies = sourceMapSources(build.read(`${module.fileName}.map`))
      .map((source) => checkoutModuleId(source))
      .filter((source) => held.has(source))
    return copies.map(
      (source) =>
        `out/main/${module.fileName} holds a copy of ${source}, which the main bundle holds too; ` +
        'list it as a peer of the lazy module (its peer packages or sources), so the main bundle hands its own over.',
    )
  })
}

/**
 * Failures for `check:main-bundle`: a lazy module file a process required while the main bundle
 * started (main-bundle-startup-externals.ts). Its loader ran at startup, so every such process
 * reads and compiles the megabytes the file was made to keep out of its startup. The file requires
 * only Node built-ins, so the packages the start loaded cannot show it.
 */
export function lazyModuleStartupFailures(
  results: readonly StartupProbeResult[],
  files: readonly string[] = MAIN_LAZY_MODULE_FILES,
) {
  return results.flatMap((result) =>
    result.files
      .filter((file) => files.includes(file))
      .map(
        (file) =>
          `\`${['openwaggle', ...result.argv].join(' ')}\` loads ${file} while the main bundle starts; ` +
          'its loader must run only on the first use of what it loads (scripts/vite/main-lazy-modules.ts).',
      ),
  )
}

/**
 * The lazy modules a packaged app's `app.asar` lacks, given its entries (`/out/main/…`). The main
 * bundle fails to load a missing one only when the feature is first used, and a Session then runs
 * without the feature's tools, so `packaged-app:smoke` checks the pack for them.
 */
export function missingPackagedLazyModules(asarEntries: readonly string[]) {
  const entries = new Set(asarEntries)
  return MAIN_LAZY_MODULE_FILES.map((file) => `/out/main/${file}`).filter(
    (entry) => !entries.has(entry),
  )
}
