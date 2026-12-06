import { createRequire } from 'node:module'
import path from 'node:path'
import { BUN_REIMPLEMENTED_PACKAGES } from '../vite/node-builtins'

/**
 * The exports of the lazy module `fileName` beside the smoke bundle if this process required it,
 * else null: read from Node's module cache, so reading it loads nothing.
 */
export function loadedModuleExports(bundleDirectory: string, fileName: string) {
  const file = path.join(bundleDirectory, fileName)
  const loaded: unknown = createRequire(file).cache[file]?.exports
  return loaded ?? null
}

/** The files of the installed package `name` this process required, read from the same cache. */
function loadedPackageFiles(bundleDirectory: string, name: string) {
  const directory = `${path.sep}node_modules${path.sep}${name}${path.sep}`
  const { cache } = createRequire(path.join(bundleDirectory, 'smoke.js'))
  return Object.keys(cache).filter((file) => file.includes(directory))
}

/**
 * Fails when this process required an installed copy of a package Bun reimplements. Bun builds the
 * smoke bundle and lists those packages among its built-ins, which a build leaves as a `require`:
 * the main build resolves them as Node does (scripts/vite/node-builtins.ts), so the app's bundle
 * and this one hold undici's stand-in and their own `ws`, and neither requires the package.
 */
export function expectNoBunReimplementedPackage(bundleDirectory: string, when: string) {
  for (const name of BUN_REIMPLEMENTED_PACKAGES) {
    if (loadedPackageFiles(bundleDirectory, name).length === 0) continue
    throw new Error(
      `Pi main bundle smoke: ${when}, the bundle had required the installed ${name}, which the main bundle never does`,
    )
  }
}
