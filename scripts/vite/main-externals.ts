import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'
import { EAGER_MAIN_EXTERNALS } from './lazy-external-requires'

export const ALWAYS_EXTERNAL = ['electron', 'bufferutil', 'utf-8-validate', 'node-pty']
export const BUNDLED_DEPS = [
  'effect',
  '@effect/platform-node',
  '@diegogbrisa/ts-match',
  '@openwaggle/extension-sdk',
  '@openwaggle/pi-waggle',
  // OpenWaggle's web search fork ships TypeScript source and no build, so only the bundle runs it.
  '@openwaggle/web-access',
  '@openwaggle/waggle-core',
  '@earendil-works/pi-coding-agent',
  '@earendil-works/pi-agent-core',
  '@earendil-works/pi-ai',
  '@earendil-works/pi-mcp',
  '@earendil-works/pi-tui',
  'jiti',
  '@modelcontextprotocol/client',
  '@modelcontextprotocol/node',
  '@modelcontextprotocol/server',
  'typebox',
  'fast-glob',
  'diff',
  'smol-toml',
  'jszip',
  'mammoth',
  // plist 5 is ESM-only (no require/default export condition), so it cannot
  // be externalized into the CJS main bundle; bundle it like the other
  // ESM-only dependencies above.
  'plist',
  // Pure-JS packages made of many small files. As externals, every process resolved, read and
  // compiled each of their files at startup (≈150 ms: startup-main.md, A-F4); bundled, they are
  // part of the main bundle's compile cache and evaluate only when their importer does. Natives,
  // WASM readers and packages that locate files beside themselves stay external.
  'undici',
  'ws',
  'proper-lockfile',
  'ignore',
  'jsonc-parser',
  'remark-parse',
  'unified',
  'yauzl',
  'chokidar',
]

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null
}

function dependencyNamesFromPackageJson(value: unknown) {
  // Narrowed with `in`: the build config loads this file before the `@shared` alias exists.
  const dependencies = isObject(value) && 'dependencies' in value ? value.dependencies : undefined
  return isObject(dependencies) ? Object.keys(dependencies) : []
}

/**
 * Vite 8 (Rolldown) only accepts `string[]` for `external`, not RegExp.
 * electron-vite's `externalizeDepsPlugin` and preset plugin both add RegExp
 * patterns to `rolldownOptions.external`, which Rolldown silently ignores in
 * SSR mode (`ssr.noExternal: true`). This plugin runs last and replaces the
 * external array with a pure-string list derived from package.json deps.
 */
export function mainExternalPackages() {
  const packageJson: unknown = JSON.parse(readFileSync(resolve('package.json'), 'utf-8'))
  const allDeps = dependencyNamesFromPackageJson(packageJson)
  const externalDeps = allDeps.filter(
    (dependency) =>
      !BUNDLED_DEPS.some(
        (bundledDependency) =>
          dependency === bundledDependency || dependency.startsWith(`${bundledDependency}/`),
      ),
  )
  return new Set([...ALWAYS_EXTERNAL, ...externalDeps])
}

const MAIN_EXTERNAL_PACKAGES = mainExternalPackages()

/**
 * Externals other than Electron are required where their importer first runs instead of at the
 * top of the main bundle (scripts/vite/lazy-external-requires.ts). They are resolved by that
 * plugin, so they are kept out of Rolldown's own `external` list.
 */
export function isLazyMainExternal(packageName: string) {
  return MAIN_EXTERNAL_PACKAGES.has(packageName) && !EAGER_MAIN_EXTERNALS.includes(packageName)
}

/**
 * Subpaths the main bundle imports from an external package's installed copy. Rolldown matches
 * `external` ids exactly, so without its entry here a subpath of an external package is bundled.
 * The web search fork (`@openwaggle/web-access`) reads PDFs with `unpdf` and `unpdf/pdfjs`, from
 * the copy the attachment parser worker loads (RUNTIME_RESOLVED_PACKAGES).
 */
const EXTERNAL_SUBPATHS = ['unpdf/pdfjs']

/** Rolldown's string-only `external` list, from the entries the config resolved with. */
export function mainRolldownExternals(resolved: unknown) {
  const external = [...MAIN_EXTERNAL_PACKAGES].filter(
    (dependency) => !isLazyMainExternal(dependency),
  )
  const existing = Array.isArray(resolved)
    ? resolved.filter(
        (entry): entry is string => typeof entry === 'string' && !isLazyMainExternal(entry),
      )
    : []
  return [...new Set([...existing, ...external, ...EXTERNAL_SUBPATHS])]
}

export function rolldownExternalFixPlugin() {
  return {
    name: 'vite:rolldown-external-fix',
    enforce: 'post',
    configResolved(config) {
      // Strip RegExp entries from the resolved external array and ensure all
      // deps are present as plain strings (Rolldown only accepts string[]).
      config.build.rolldownOptions.external = mainRolldownExternals(
        config.build.rolldownOptions.external,
      )
    },
  } satisfies Plugin
}
