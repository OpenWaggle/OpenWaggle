import { createRequire } from 'node:module'
import path from 'node:path'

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
export function loadedPackageFiles(bundleDirectory: string, name: string) {
  const directory = `${path.sep}node_modules${path.sep}${name}${path.sep}`
  const { cache } = createRequire(path.join(bundleDirectory, 'smoke.js'))
  return Object.keys(cache).filter((file) => file.includes(directory))
}
