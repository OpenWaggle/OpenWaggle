import path from 'node:path'
import { defineConfig } from 'electron-vite'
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

/**
 * OpenWaggle's Electron main build, unchanged except for its entry and output directory. Bun runs
 * this build and Node the app's; the main build resolves built-ins as Node does under either
 * (scripts/vite/node-builtins.ts).
 */
export default defineConfig({
  main: {
    ...main,
    build: {
      ...main.build,
      outDir: PI_MAIN_BUNDLE_SMOKE_OUT_DIR,
      emptyOutDir: true,
      lib: { entry: path.resolve('scripts/support/pi-main-bundle-smoke-entry.ts') },
    },
  },
})
