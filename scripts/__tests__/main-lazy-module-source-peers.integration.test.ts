import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as state from '../../tests/fixtures/lazy-module-source-peers/state'
import { sharedModuleCopyFailures } from '../main-bundle-lazy-modules'
import { buildMainLazyModule, type MainLazyModule } from '../vite/main-lazy-modules'

/**
 * A lazy module built from OpenWaggle's own source shares the main bundle's modules with state
 * instead of holding copies (`peers.sources`, scripts/vite/main-lazy-modules.ts). The fixture's
 * own code adds to a count kept in a module the main bundle holds, as the Workspace handoff takes
 * the Git mutation lock the rest of the process takes.
 */
const FIXTURE = 'tests/fixtures/lazy-module-source-peers'
const STATE = `${FIXTURE}/state.ts`

function lazyModule(fileName: string, sources: readonly string[]) {
  const module: MainLazyModule = {
    entry: path.resolve(FIXTURE, 'entry.ts'),
    fileName,
    external: [],
    peers: { packages: [], sources, slot: path.resolve(FIXTURE, 'peers.ts'), slotExport: 'peer' },
    owns: [],
  }
  return module
}

const SHARING = lazyModule('source-peers-sharing.js', [STATE])
const COPYING = lazyModule('source-peers-copying.js', [])

let outDir = ''

beforeAll(async () => {
  await mkdir(path.resolve('.tmp'), { recursive: true })
  outDir = await mkdtemp(path.resolve('.tmp', 'lazy-module-source-peers-'))
  await Promise.all([buildMainLazyModule(SHARING, outDir), buildMainLazyModule(COPYING, outDir)])
}, 120_000)

afterAll(async () => {
  await rm(outDir, { recursive: true, force: true })
})

interface FixtureModule {
  readonly load: (peers: Readonly<Record<string, object>>) => Promise<{ bumpTwice: () => number }>
}

function isFixtureModule(value: unknown): value is FixtureModule {
  return typeof value === 'object' && value !== null && 'load' in value
}

async function loadBuilt(module: MainLazyModule) {
  const loaded: unknown = createRequire(import.meta.url)(path.join(outDir, module.fileName))
  if (!isFixtureModule(loaded)) throw new Error(`${module.fileName} exports no load.`)
  return loaded.load({ [STATE]: state })
}

/** The build as `check:main-bundle` reads it, with a main chunk that holds the state module. */
function checkedBuild() {
  return {
    emitted: new Set([SHARING.fileName, COPYING.fileName]),
    chunks: [{ file: 'index.js', modules: ['src/main/index.ts', STATE] }],
    read: (file: string) => readBuilt(file),
  }
}

const builtFiles = new Map<string, string>()
function readBuilt(file: string) {
  const source = builtFiles.get(file)
  if (source === undefined) throw new Error(`read ${file}`)
  return source
}

describe('a lazy module of own source with peer sources', () => {
  it('adds to the count the main bundle keeps, not to a copy of its own', async () => {
    const before = state.counter.value
    const own = await loadBuilt(SHARING)

    expect(own.bumpTwice()).toBe(before + 2)
    expect(state.counter.value).toBe(before + 2)
  })

  // What the check guards: without the peer, the lazy file holds its own count, which nothing
  // in the main bundle sees, as a copied mutation lock would be a lock no other caller takes.
  it('holds a copy when the module is no peer, and the main bundle check fails it', async () => {
    const before = state.counter.value
    const own = await loadBuilt(COPYING)

    expect(own.bumpTwice()).toBe(2)
    expect(state.counter.value).toBe(before)

    for (const module of [SHARING, COPYING]) {
      const map = `${module.fileName}.map`
      builtFiles.set(map, await readFile(path.join(outDir, map), 'utf8'))
    }
    expect(sharedModuleCopyFailures(checkedBuild(), [SHARING])).toEqual([])
    expect(sharedModuleCopyFailures(checkedBuild(), [COPYING])).toEqual([
      expect.stringContaining(`out/main/${COPYING.fileName} holds a copy of ${STATE}`),
    ])
  })
})
