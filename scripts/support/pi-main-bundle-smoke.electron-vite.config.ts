import path from 'node:path'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'
import appConfig from '../../electron.vite.config'
import type { MainLazyModuleBuildOptions } from '../vite/main-lazy-modules'

export const PI_MAIN_BUNDLE_SMOKE_OUT_DIR = path.resolve('out/pi-main-bundle-smoke')

const main = appConfig.main
if (!main || typeof main !== 'object') {
  throw new Error('electron.vite.config.ts has no main config.')
}

/**
 * What the main build hands its lazy modules' builds (`mainLazyModulesPlugin`): its `define` and
 * aliases. The smoke builds them itself, as the plugin emits them only beside the app's `index.js`.
 */
export const PI_MAIN_BUNDLE_SMOKE_LAZY_MODULE_OPTIONS: MainLazyModuleBuildOptions = {
  define: main.define ?? {},
  alias: main.resolve?.alias ?? [],
}

const UNDICI_SPECIFIERS = ['undici', 'node:undici']

/**
 * Bun, which runs this build, lists the npm packages it reimplements (undici and ws) among its
 * built-ins, and electron-vite makes every built-in external before a plugin sees the import. The
 * app's build runs under Node, where undici is a package and Pi's import of it resolves to the
 * undici module's stand-in (scripts/vite/undici-lazy-module.ts). Left external here, the installed
 * undici would load as this bundle is evaluated, and neither the stand-in nor the dispatcher of
 * Node's fetch would be the app's. ws stays a `require` of the installed package in this bundle,
 * as Vite's own resolver reads the same list; the app's build bundles it.
 */
function undiciAsPackagePlugin() {
  return {
    name: 'openwaggle:smoke-undici-as-package',
    enforce: 'post',
    configResolved(config) {
      const { external } = config.build.rolldownOptions
      if (!Array.isArray(external)) {
        throw new Error('The main build no longer lists its external modules.')
      }
      config.build.rolldownOptions.external = external.filter(
        (module) => typeof module !== 'string' || !UNDICI_SPECIFIERS.includes(module),
      )
    },
  } satisfies Plugin
}

/**
 * OpenWaggle's Electron main build, unchanged except for its entry and output directory, and for
 * resolving undici as the app's build does when Bun runs this one.
 */
export default defineConfig({
  main: {
    ...main,
    plugins: [...(main.plugins ?? []), undiciAsPackagePlugin()],
    build: {
      ...main.build,
      outDir: PI_MAIN_BUNDLE_SMOKE_OUT_DIR,
      emptyOutDir: true,
      lib: { entry: path.resolve('scripts/support/pi-main-bundle-smoke-entry.ts') },
    },
  },
})
