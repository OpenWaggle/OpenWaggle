import { builtinModules } from 'node:module'
import type { Plugin } from 'vite'

/**
 * The npm packages Bun reimplements and so lists among its built-in modules. Node has neither: the
 * app bundles them or loads them from node_modules.
 */
export const BUN_REIMPLEMENTED_PACKAGES: ReadonlySet<string> = new Set(['undici', 'ws'])

/** The built-in modules Node has, whichever runtime reads the list. */
export const NODE_BUILTIN_MODULES = builtinModules.filter(
  (name) => name !== 'bun' && !name.startsWith('bun:') && !BUN_REIMPLEMENTED_PACKAGES.has(name),
)

function isBunReimplementedPackage(specifier: string) {
  return BUN_REIMPLEMENTED_PACKAGES.has(specifier.replace(/^node:/u, ''))
}

/** Whether a build's external modules may hold one of the packages where no name shows it. */
function mayHideReimplementedPackage(external: unknown) {
  if (typeof external === 'function') return true
  const listed: unknown[] = Array.isArray(external) ? external : [external]
  return listed.some(
    (module) =>
      module instanceof RegExp && [...BUN_REIMPLEMENTED_PACKAGES].some((name) => module.test(name)),
  )
}

/**
 * Fails a build whose external modules are a function, which cannot be read, or hold a pattern that
 * matches one of the packages, under a runtime that lists one as a built-in: the package would
 * stay a `require` of the installed one, and nothing would say so.
 */
export function refuseUnreadableExternal(
  external: unknown,
  runtimeBuiltins: readonly string[] = builtinModules,
) {
  if (!mayHideReimplementedPackage(external)) return
  if (!runtimeBuiltins.some(isBunReimplementedPackage)) return
  throw new Error(
    "The build's external modules are a function, or hold a pattern that matches a package this " +
      `runtime lists as built-in (${[...BUN_REIMPLEMENTED_PACKAGES].join(', ')}), so the package ` +
      'cannot be taken out of them by name (scripts/vite/node-builtins.ts).',
  )
}

/**
 * Makes a build of main-process code resolve built-in modules as Node does when Bun runs the build.
 *
 * The app's build runs under Node, but the bundle smoke and the tests build the same code in a Bun
 * process (`build()` called in-process). Vite and electron-vite read the running runtime's list of
 * built-ins, in which Bun names undici and ws: electron-vite makes every built-in external before
 * a plugin's `resolveId` runs, and Vite's resolver leaves a built-in as a `require`. Built there,
 * Pi's import of undici was a `require` of the installed package instead of the undici module's
 * stand-in, and `ws` a `require` instead of bundled code, so the smoke ran a bundle the app never
 * ships. Under Node this changes nothing.
 */
export function nodeBuiltinsPlugin() {
  return {
    name: 'openwaggle:node-builtins',
    enforce: 'post',
    config() {
      // Vite's own default for a server build, with Node's list in place of the runtime's.
      return { resolve: { builtins: [...NODE_BUILTIN_MODULES, /^node:/u, /^bun:/u] } }
    },
    configResolved(config) {
      const options = config.build.rolldownOptions
      const { external } = options
      refuseUnreadableExternal(external)
      if (external === undefined || typeof external === 'function') return
      options.external = (Array.isArray(external) ? external : [external]).filter(
        (module) => typeof module !== 'string' || !isBunReimplementedPackage(module),
      )
    },
  } satisfies Plugin
}
