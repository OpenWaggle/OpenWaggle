import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadFastGlobModule } from '../../src/main/adapters/fast-glob/fast-glob'
import { FAST_GLOB_MODULE_FILE_NAME } from '../../src/main/adapters/fast-glob/fast-glob-module-file'
import { FAST_GLOB_LAZY_MODULE, isFastGlobSyncFile } from '../vite/fast-glob-lazy-module'
import { buildMainLazyModules, MAIN_LAZY_MODULES } from '../vite/main-lazy-modules'

/**
 * The fast-glob file as the main build emits it (scripts/vite/fast-glob-lazy-module.ts), loaded by
 * its loader. Built inside the checkout, as beside the main bundle.
 */
let outDir = ''
let project = ''

const NODE = {
  requireFile: createRequire(import.meta.url),
  flushCompileCache: () => undefined,
  defer: () => undefined,
}

beforeAll(async () => {
  await mkdir(path.resolve('.tmp'), { recursive: true })
  outDir = await mkdtemp(path.resolve('.tmp', 'fast-glob-lazy-module-'))
  project = path.join(outDir, 'project')
  for (const file of [
    'package.json',
    'packages/app/package.json',
    'packages/lib/package.json',
    'packages/lib/node_modules/dep/package.json',
    'src/index.ts',
  ]) {
    await mkdir(path.dirname(path.join(project, file)), { recursive: true })
    await writeFile(path.join(project, file), '{}')
  }
  await buildMainLazyModules([FAST_GLOB_LAZY_MODULE], outDir, {})
}, 120_000)

afterAll(async () => {
  await rm(outDir, { recursive: true, force: true })
})

function fastGlobFile() {
  return loadFastGlobModule(path.join(outDir, FAST_GLOB_MODULE_FILE_NAME), NODE)
}

describe('the fast-glob file', () => {
  it('is a main lazy module', () => {
    expect(MAIN_LAZY_MODULES).toContain(FAST_GLOB_LAZY_MODULE)
  })

  it('lists workspace package folders with the options project task discovery passes', async () => {
    const glob = await fastGlobFile()

    const folders = await glob(['packages/*'], {
      cwd: project,
      onlyDirectories: true,
      followSymbolicLinks: false,
      deep: 2,
      unique: true,
      ignore: ['**/node_modules/**'],
    })

    expect(folders.toSorted()).toEqual(['packages/app', 'packages/lib'])
  })

  it("matches with the main bundle's micromatch, handed over as a peer", async () => {
    const glob = await fastGlobFile()

    const files = await glob('**/*', {
      cwd: project,
      onlyFiles: true,
      ignore: ['**/node_modules/**'],
    })

    expect(files.toSorted()).toEqual([
      'package.json',
      'packages/app/package.json',
      'packages/lib/package.json',
      'src/index.ts',
    ])
  })

  it('carries a stand-in for the synchronous API, which throws', async () => {
    const glob = await fastGlobFile()

    expect(() => glob.sync('**/*', { cwd: project })).toThrow(
      "fast-glob's synchronous API is not in OpenWaggle's build",
    )
  })
})

describe('isFastGlobSyncFile', () => {
  it('names the synchronous files of fast-glob and its walkers, on any OS', () => {
    expect(
      isFastGlobSyncFile('/repo/node_modules/.bun/x/node_modules/fast-glob/out/providers/sync.js'),
    ).toBe(true)
    expect(
      isFastGlobSyncFile('C:\\repo\\node_modules\\@nodelib\\fs.scandir\\out\\providers\\sync.js'),
    ).toBe(true)
    expect(isFastGlobSyncFile('/repo/node_modules/fast-glob/out/providers/async.js')).toBe(false)
  })
})
