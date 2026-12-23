import type { Plugin } from 'vite'
import { comparablePath } from './comparable-path'

/**
 * A file of the package a lazy module is built from that the main bundle keeps, and that the lazy
 * module must act on through the main bundle's copy rather than one of its own. No lazy module uses
 * one today: highlight.js's core was the last, until the core moved into its languages module
 * (scripts/vite/highlight-languages-lazy-module.ts).
 */
export interface MainLazyModuleStandIn {
  /** How the module's loader in the main bundle imports the file, by the package's name. */
  readonly specifier: string
  /** The file, as the build resolves it. */
  readonly file: string
  /** The source module that takes the file's place in the lazy module's own build. */
  readonly module: string
}

/** One group of package specifiers resolved to a single loader in the main build. */
export interface MainLazyModuleReplacement {
  readonly specifiers: readonly string[]
  readonly loader: string
}

/** What the main build reads of a lazy module to resolve its loader's imports. */
interface LoaderStandIns {
  readonly replaces?: { readonly loader: string } | readonly { readonly loader: string }[]
  readonly standIns?: readonly MainLazyModuleStandIn[]
}

/** A lazy module's `replaces`, one group or several, as a list of groups. */
export function replacementsOf<R extends { readonly loader: string }>(
  replaces: R | readonly R[] | undefined,
) {
  if (replaces === undefined) return []
  return 'loader' in replaces ? [replaces] : replaces
}

/**
 * Whether a module id names the file at `file`, both absolute. Vite writes ids its own way (with
 * forward slashes on Windows), not as the build computed the path, so they are compared as text
 * the OS has no say in: a unit test on any OS then shows the Windows match.
 */
function isFile(id: string, file: string) {
  return comparablePath(id) === comparablePath(file)
}

/** The source module that takes the place of the resolved file `id` in a lazy module's build. */
function standInModuleOf(standIns: readonly MainLazyModuleStandIn[], id: string) {
  return standIns.find((standIn) => isFile(id, standIn.file))?.module ?? null
}

/** The bundled modules that are a file the main bundle keeps, which the module must not carry. */
export function bundledStandInFiles(
  standIns: readonly MainLazyModuleStandIn[],
  moduleIds: readonly string[],
) {
  return moduleIds.filter((id) => standInModuleOf(standIns, id) !== null)
}

/**
 * In the main build, the file a loader's import of a file the main bundle keeps resolves to: the
 * package is Pi's dependency, not the app's, so the app's source cannot resolve it by name, and it
 * must be the module the main bundle already holds, not a second copy. Null for any other import.
 */
export function loaderStandInFileOf(
  source: string,
  importer: string | undefined,
  modules: readonly LoaderStandIns[],
) {
  if (importer === undefined) return null
  const module = modules.find((candidate) =>
    replacementsOf(candidate.replaces).some(({ loader }) => isFile(importer, loader)),
  )
  return module?.standIns?.find((standIn) => standIn.specifier === source)?.file ?? null
}

/**
 * The plugins a lazy module's build adds for its stand-ins: each import that resolves to a file the
 * main bundle keeps, however the package spells it, resolves to the stand-in instead, and a build
 * that bundles one anyway fails.
 */
export function lazyModuleStandInsPlugins(
  fileName: string,
  standIns: readonly MainLazyModuleStandIn[] | undefined,
) {
  if (standIns === undefined) return []
  const plugin = {
    name: 'openwaggle:main-lazy-module-stand-ins',
    enforce: 'pre',
    resolveId: {
      order: 'pre',
      async handler(source, importer, options) {
        if (importer === undefined) return null
        const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
        if (resolved === null) return null
        return standInModuleOf(standIns, resolved.id) ?? resolved
      },
    },
    generateBundle(_options, bundle) {
      const bundled = bundledStandInFiles(
        standIns,
        Object.values(bundle).flatMap((output) =>
          output.type === 'chunk' ? Object.keys(output.modules) : [],
        ),
      )
      if (bundled.length === 0) return
      throw new Error(
        `${fileName} bundles ${bundled.join(', ')}, which the main bundle keeps: its stand-in ` +
          'must take its place, or the module acts on a copy of its own.',
      )
    },
  } satisfies Plugin
  return [plugin]
}
