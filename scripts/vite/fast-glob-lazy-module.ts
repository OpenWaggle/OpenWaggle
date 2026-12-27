import path from 'node:path'
import type { Plugin } from 'vite'
import { FAST_GLOB_MODULE_FILE_NAME } from '../../src/main/utils/main-lazy-module-file-names'
import { FAST_GLOB_PEER_PACKAGES } from '../../src/main/adapters/fast-glob/fast-glob-module-file'
import { comparablePath } from './comparable-path'
import type { MainLazyModule } from './main-lazy-modules'

/**
 * The files of fast-glob's synchronous API (`glob.sync`) and of the walkers only it reaches, as
 * paths inside `node_modules`. OpenWaggle calls fast-glob's promise API only, so the file carries
 * one stand-in for them instead (3.4 KB less): a call of the synchronous API throws.
 */
export const FAST_GLOB_SYNC_FILES = [
  'fast-glob/out/providers/sync.js',
  'fast-glob/out/readers/sync.js',
  '@nodelib/fs.walk/out/providers/sync.js',
  '@nodelib/fs.walk/out/readers/sync.js',
  '@nodelib/fs.scandir/out/providers/sync.js',
  '@nodelib/fs.stat/out/providers/sync.js',
] as const

const SYNC_STAND_IN_ID = '\0openwaggle-fast-glob-sync-stand-in'

/** Every export of the stand-in is a function that throws, whether it is called or constructed. */
export const FAST_GLOB_SYNC_STAND_IN_SOURCE = `function unavailable() {
  throw new Error("fast-glob's synchronous API is not in OpenWaggle's build; use its promise API.")
}
module.exports = new Proxy({}, { get: (_target, key) => (key === '__esModule' ? true : unavailable) })
`

/** Whether the resolved module id is one of `FAST_GLOB_SYNC_FILES`. */
export function isFastGlobSyncFile(id: string) {
  const comparable = comparablePath(id)
  return FAST_GLOB_SYNC_FILES.some((file) => comparable.endsWith(`/node_modules/${file}`))
}

function fastGlobSyncStandInPlugin() {
  return {
    name: 'openwaggle:fast-glob-sync-stand-in',
    enforce: 'pre',
    resolveId: {
      order: 'pre',
      async handler(source, importer, options) {
        if (importer === undefined || !source.startsWith('.')) return null
        const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
        if (resolved === null || !isFastGlobSyncFile(resolved.id)) return resolved
        return SYNC_STAND_IN_ID
      },
    },
    load(id) {
      return id === SYNC_STAND_IN_ID
        ? { code: FAST_GLOB_SYNC_STAND_IN_SOURCE, moduleType: 'js' }
        : null
    },
  } satisfies Plugin
}

/**
 * fast-glob (src/main/adapters/fast-glob/fast-glob-module-file.ts), for a project's file index and
 * its JavaScript workspace packages. The file bundles fast-glob and the packages only it brings;
 * micromatch, which project task discovery also imports, is handed over. Carried by ADR 0096's
 * extension installs, whose own modules would otherwise have grown `main.startup.modules`.
 */
export const FAST_GLOB_LAZY_MODULE: MainLazyModule = {
  entry: path.resolve('src/main/adapters/fast-glob/fast-glob-module-entry.ts'),
  fileName: FAST_GLOB_MODULE_FILE_NAME,
  external: [],
  peers: {
    packages: FAST_GLOB_PEER_PACKAGES,
    slot: path.resolve('src/main/adapters/fast-glob/fast-glob-module-peers.ts'),
    slotExport: 'fastGlobPeer',
  },
  owns: [
    'fast-glob',
    '@nodelib/fs.walk',
    '@nodelib/fs.scandir',
    '@nodelib/fs.stat',
    'merge2',
    'glob-parent',
    'is-glob',
    'is-extglob',
    'fastq',
    'reusify',
    'queue-microtask',
    'run-parallel',
  ],
  plugins: [fastGlobSyncStandInPlugin()],
}
