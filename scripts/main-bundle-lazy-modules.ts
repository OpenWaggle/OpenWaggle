import { dirnameJoinedNames } from './main-bundle-dirname-joins'
import { disallowedTopLevelRequires } from './main-bundle-requires'
import { MAIN_LAZY_MODULES, packageOfModule } from './vite/main-lazy-modules'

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

/**
 * What `check:main-bundle` requires of the main bundle's lazy modules
 * (scripts/vite/main-lazy-modules.ts). Each is emitted. A main chunk loads it from
 * `path.join(__dirname, …)`, where the build put it. It requires nothing but Node built-ins when it
 * loads, so loading it costs only what the feature first uses. And no main chunk holds a module of
 * a package it owns: one import of the package from the main bundle's own source would put all of
 * it back into what every process reads at startup, with every other gate green.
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
    for (const chunk of build.chunks) {
      const held = chunk.modules.find((id) => {
        const owner = packageOfModule(id)
        return owner !== null && owned.has(owner)
      })
      if (held === undefined) continue
      failures.push(
        `out/main/${chunk.file} holds ${held}: ${module.owns.join(', ')} belongs in ${module.fileName}, ` +
          'so no process reads it at startup. Import it only through the lazy module.',
      )
    }
    return failures
  })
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
