import { readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { UNDICI_MODULE_FILE_NAME } from '../../src/main/adapters/undici/undici-module-file'
import type { MainLazyModule } from './main-lazy-modules'

/**
 * The entry Node requires of the undici Pi imports: its manifest's `main`. Bun resolves a bare
 * `undici` to a builtin of its own, so the package is found by its manifest. Pi's undici and the
 * app's are one install (undici-lazy-module.unit.test.ts), so the file holds the undici every
 * importer in the main bundle had.
 */
function piUndiciEntry() {
  const piManifest = realpathSync(
    path.resolve('node_modules/@earendil-works/pi-coding-agent/package.json'),
  )
  const manifest = realpathSync(createRequire(piManifest).resolve('undici/package.json'))
  const fields: unknown = JSON.parse(readFileSync(manifest, 'utf8'))
  // Narrowed with `in`: the build config loads this file before the `@shared` alias exists.
  const main =
    typeof fields === 'object' && fields !== null && 'main' in fields ? fields.main : null
  if (typeof main !== 'string') throw new Error(`${manifest} names no main entry.`)
  return path.join(path.dirname(manifest), main)
}

/**
 * undici (src/main/adapters/undici/undici-module-file.ts), built from its CommonJS entry. Its
 * importers reach it two ways: OpenWaggle's own code through the typed loader in
 * src/main/adapters/undici/undici.ts, and Pi's `import * as undici from "undici"`, in the main build
 * only, through a stand-in exporting what Pi uses (PI_UNDICI_IMPORTS), each member loading the file
 * on its first use. Both load the same file, so a process has one undici.
 */
export const UNDICI_LAZY_MODULE: MainLazyModule = {
  entry: piUndiciEntry(),
  fileName: UNDICI_MODULE_FILE_NAME,
  // Only Node built-ins, which undici requires where it uses them.
  external: [],
  owns: ['undici'],
  replaces: {
    specifiers: ['undici'],
    loader: path.resolve('src/main/adapters/pi/undici/pi-undici.ts'),
  },
}
