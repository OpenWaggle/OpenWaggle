import { copyFile, mkdtemp, mkdir, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { build } from 'vite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { disallowedTopLevelRequires, topLevelRequires } from '../main-bundle-requires'
import { lazyExternalRequiresPlugin } from '../vite/lazy-external-requires'

const FAKE_EXTERNAL = 'openwaggle-fake-external'
const LOADED_FLAG = '__openwaggleFakeExternalLoaded'

let fixtureRoot = ''

/** The modules the bundle is built from and the fake external they import, in tests/fixtures. */
const FIXTURE_FILES = path.join(import.meta.dirname, '../../tests/fixtures/lazy-external-requires')

async function writeFixture() {
  fixtureRoot = await mkdtemp(path.join(tmpdir(), 'openwaggle-lazy-external-'))
  const packageRoot = path.join(fixtureRoot, 'node_modules', FAKE_EXTERNAL)
  await mkdir(packageRoot, { recursive: true })
  await Promise.all([
    copyFile(
      path.join(FIXTURE_FILES, 'fake-external-package.json'),
      path.join(packageRoot, 'package.json'),
    ),
    // Written without type syntax, so it is installed as is under the package's .js name.
    copyFile(path.join(FIXTURE_FILES, 'fake-external.ts'), path.join(packageRoot, 'index.js')),
    copyFile(path.join(FIXTURE_FILES, 'used-later.ts'), path.join(fixtureRoot, 'used-later.ts')),
    copyFile(path.join(FIXTURE_FILES, 'entry.ts'), path.join(fixtureRoot, 'entry.ts')),
  ])
}

async function bundle(label: string, lazy: boolean) {
  const outDir = path.join(fixtureRoot, `out-${label}`)
  await build({
    configFile: false,
    logLevel: 'silent',
    root: fixtureRoot,
    plugins: lazy ? [lazyExternalRequiresPlugin((specifier) => specifier === FAKE_EXTERNAL)] : [],
    ssr: { noExternal: true, target: 'node' },
    build: {
      ssr: path.join(fixtureRoot, 'entry.ts'),
      outDir,
      emptyOutDir: true,
      minify: false,
      rolldownOptions: {
        external: lazy ? [] : [FAKE_EXTERNAL],
        output: { format: 'cjs', entryFileNames: 'entry.js', codeSplitting: false },
      },
    },
  })
  const file = path.join(outDir, 'entry.js')
  return { file, source: await readFile(file, 'utf8') }
}

function isRunnableBundle(value: unknown): value is { run: () => Promise<unknown> } {
  return (
    typeof value === 'object' && value !== null && 'run' in value && typeof value.run === 'function'
  )
}

describe('lazyExternalRequiresPlugin', () => {
  beforeAll(writeFixture)
  afterAll(async () => {
    Reflect.deleteProperty(globalThis, LOADED_FLAG)
    await rm(fixtureRoot, { recursive: true, force: true })
  })

  it('without it, a one-file CommonJS bundle hoists an external used only by a lazy module', async () => {
    const { source } = await bundle('hoisted', false)

    expect(topLevelRequires(source)).toContain(FAKE_EXTERNAL)
    expect(disallowedTopLevelRequires(source)).toEqual([FAKE_EXTERNAL])
  })

  it('requires the external only when its importer first runs', async () => {
    const { file, source } = await bundle('lazy', true)
    expect(topLevelRequires(source)).not.toContain(FAKE_EXTERNAL)

    Reflect.deleteProperty(globalThis, LOADED_FLAG)
    const loaded: unknown = createRequire(file)(file)
    expect(Reflect.get(globalThis, LOADED_FLAG)).toBeUndefined()
    if (!isRunnableBundle(loaded)) throw new Error('The fixture bundle does not export run().')

    await expect(loaded.run()).resolves.toBe(42)
    expect(Reflect.get(globalThis, LOADED_FLAG)).toBe(true)
  })
})

describe('topLevelRequires', () => {
  it('reads the requires that run when the bundle loads, not those inside functions', () => {
    const source = [
      'let electron = require("electron");',
      'let zod = __toESM$2(require("zod"));',
      'require("side-effect");',
      'var require_lazy = __commonJSMin(((exports, module) => {',
      '\tmodule.exports = require("undici");',
      '}));',
      'function later() { return require("sharp") }',
      'const shared = require("./effect-Ab12.js");',
    ].join('\n')

    expect(topLevelRequires(source)).toEqual(['./effect-Ab12.js', 'electron', 'side-effect', 'zod'])
    // Sibling chunks of the same build are budgeted by the chunk graph instead.
    expect(disallowedTopLevelRequires(source)).toEqual(['side-effect', 'zod'])
  })

  it('reads a minified bundle, where many statements share a line', () => {
    const source =
      'var e=Object.create;let t=require("electron"),n=e(require("node:path")),r=require("ws");' +
      'var o=(e,t)=>()=>(t||e((t={exports:{}}).exports,t),t.exports),s=o((e,t)=>{t.exports=require("undici")});'

    expect(topLevelRequires(source)).toEqual(['electron', 'node:path', 'ws'])
    expect(disallowedTopLevelRequires(source)).toEqual(['ws'])
  })

  it('reads a specifier written as a template literal, and skips one built at runtime', () => {
    const source = 'let t=require(`sharp`),n=require(`node:path`),r=require(`${name}`);'

    expect(topLevelRequires(source)).toEqual(['node:path', 'sharp'])
  })
})
