import path from 'node:path'
import type { Plugin } from 'vite'
import { comparablePath } from './comparable-path'

/**
 * Modules of OpenWaggle's own that a lazy module must use through the main bundle's copy, as its
 * `peers` do packages: modules that hold state, such as the platform services and the logger, or
 * that would bring a second copy of a package the main bundle holds, such as Effect. Each import
 * that resolves to one of `files` (paths in the repository) resolves instead to a stand-in that
 * reads the module from `slot`, a source module exporting `slotExport(file)`.
 */
export interface MainLazyModulePeerFiles {
  readonly files: readonly string[]
  readonly slot: string
  readonly slotExport: string
}

const PEER_FILE_PREFIX = '\0openwaggle-lazy-module-peer-file:'

/** The peer file a resolved module id is, as listed; null for any other module. */
export function peerFileOf(peers: MainLazyModulePeerFiles, id: string, root = process.cwd()) {
  const target = comparablePath(id)
  return peers.files.find((file) => comparablePath(path.resolve(root, file)) === target) ?? null
}

/** The CommonJS body of the stand-in for one peer file: the module the main bundle handed over. */
export function peerFileSource(peers: MainLazyModulePeerFiles, file: string) {
  return `module.exports = require(${JSON.stringify(peers.slot)}).${peers.slotExport}(${JSON.stringify(file)});\n`
}

/** Resolves imports of the peer files to their stand-ins, and fails a build that bundles one. */
export function peerFilesPlugin(fileName: string, peers: MainLazyModulePeerFiles) {
  return {
    name: 'openwaggle:main-lazy-module-peer-files',
    enforce: 'pre',
    resolveId: {
      order: 'pre',
      async handler(source, importer, options) {
        if (importer === undefined || source.startsWith('\0')) return null
        const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
        if (resolved === null) return null
        const file = peerFileOf(peers, resolved.id)
        return file === null ? resolved : `${PEER_FILE_PREFIX}${file}`
      },
    },
    load(id) {
      if (!id.startsWith(PEER_FILE_PREFIX)) return null
      return { code: peerFileSource(peers, id.slice(PEER_FILE_PREFIX.length)), moduleType: 'js' }
    },
    generateBundle(_options, bundle) {
      const bundled = Object.values(bundle)
        .flatMap((output) => (output.type === 'chunk' ? Object.keys(output.modules) : []))
        .flatMap((id) => peerFileOf(peers, id) ?? [])
      if (bundled.length === 0) return
      throw new Error(
        `${fileName} bundles ${bundled.join(', ')}, which the main bundle hands it: its stand-in ` +
          'must take its place, or the module runs a copy of its own.',
      )
    },
  } satisfies Plugin
}
