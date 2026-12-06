import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { build } from 'vite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { topLevelRequires } from '../main-bundle-requires'
import { NODE_BUILTIN_MODULES, nodeBuiltinsPlugin } from '../vite/node-builtins'

const ENTRY = path.join(import.meta.dirname, '../../tests/fixtures/node-builtins/entry.ts')

let outDir = ''

beforeAll(async () => {
  outDir = await mkdtemp(path.join(tmpdir(), 'openwaggle-node-builtins-'))
})

afterAll(async () => {
  await rm(outDir, { recursive: true, force: true })
})

/**
 * The fixture entry built with the plugin, as a main worker entry is, and with the external modules
 * electron-vite lists for the main build when Bun runs it.
 */
async function bundle() {
  await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [nodeBuiltinsPlugin()],
    ssr: { noExternal: true, target: 'node' },
    build: {
      ssr: ENTRY,
      outDir,
      emptyOutDir: true,
      minify: false,
      rolldownOptions: {
        external: ['electron', /^electron\/.+/u, 'fs', 'node:fs', 'undici', 'ws', 'node:ws'],
        output: { format: 'cjs', entryFileNames: 'entry.js', codeSplitting: false },
      },
    },
  })
  return readFile(path.join(outDir, 'entry.js'), 'utf8')
}

describe("the main build's built-in modules", () => {
  // Vitest runs on Bun here, whose own list names both packages.
  it("are Node's: neither a package Bun reimplements nor a bun: module", () => {
    expect(NODE_BUILTIN_MODULES).toContain('fs')
    expect(NODE_BUILTIN_MODULES).not.toContain('undici')
    expect(NODE_BUILTIN_MODULES).not.toContain('ws')
    expect(
      NODE_BUILTIN_MODULES.filter((name) => name === 'bun' || name.startsWith('bun:')),
    ).toEqual([])
  })

  // Vite's resolver leaves a built-in of the running runtime as a `require`, and electron-vite
  // lists every one of them as external before any resolver runs.
  it('bundles a package Bun reimplements and still requires a Node built-in', async () => {
    const source = await bundle()

    expect(topLevelRequires(source)).toContain('node:fs')
    expect(topLevelRequires(source)).not.toContain('ws')
    // From ws's own source: the package is in the bundle, not required by it.
    expect(source).toContain('Sec-WebSocket-Accept')
  })
})
