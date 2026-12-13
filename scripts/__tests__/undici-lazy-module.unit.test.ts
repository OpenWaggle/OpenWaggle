import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { UNDICI_MODULE_FILE_NAME } from '../../src/main/adapters/undici/undici-module-file'
import { MAIN_LAZY_MODULES, mainBundleLoaderOf } from '../vite/main-lazy-modules'
import { UNDICI_LAZY_MODULE } from '../vite/undici-lazy-module'

describe('undici as a main lazy module', () => {
  it('is emitted beside the main bundle as undici-module.js', () => {
    expect(MAIN_LAZY_MODULES).toContain(UNDICI_LAZY_MODULE)
    expect(UNDICI_LAZY_MODULE.fileName).toBe(UNDICI_MODULE_FILE_NAME)
  })

  // Pi imports `undici` for its HTTP dispatcher code: resolved to the package, it puts undici
  // (729 KiB) back into what every process reads at startup.
  it('resolves undici to the stand-in for Pi that loads undici-module.js', () => {
    const loader = mainBundleLoaderOf('undici')

    expect(loader).toBe(path.resolve('src/main/adapters/pi/undici/pi-undici.ts'))
    expect(existsSync(String(loader))).toBe(true)
  })

  it.each(['undici-types', 'undici/lib/global.js'])('leaves %s to the resolver', (name) => {
    expect(mainBundleLoaderOf(name)).toBeNull()
  })

  // One undici in the process: the file must be built from the copy Pi would have imported, which
  // is the app's own, and from the entry Node requires of it. Bun resolves a bare `undici` to a
  // builtin, so each package is found by its manifest.
  it("builds undici-module.js from the main entry of the undici Pi resolves, the app's own", () => {
    const piManifest = realpathSync('node_modules/@earendil-works/pi-coding-agent/package.json')
    const piUndici = realpathSync(createRequire(piManifest).resolve('undici/package.json'))
    const appUndici = realpathSync(createRequire(__filename).resolve('undici/package.json'))
    const manifest: unknown = JSON.parse(readFileSync(piUndici, 'utf8'))

    expect(piUndici).toBe(appUndici)
    expect(manifest).toMatchObject({ name: 'undici', main: 'index.js' })
    expect(UNDICI_LAZY_MODULE.entry).toBe(path.join(path.dirname(piUndici), 'index.js'))
  })

  it('owns undici and loads no package at runtime', () => {
    expect(UNDICI_LAZY_MODULE).toMatchObject({ owns: ['undici'], external: [] })
  })
})
