import path from 'node:path'
import {
  MEMORY_VAULT_MODULE_FILE_NAME,
  MEMORY_VAULT_PEER_FILES,
  MEMORY_VAULT_PEER_PACKAGES,
} from '../../src/main/adapters/memory/memory-vault-module-file'
import { peerFilesPlugin } from './main-lazy-module-peer-files'
import type { MainLazyModule } from './main-lazy-modules'

const SLOT = path.resolve('src/main/adapters/memory/memory-vault-module-peers.ts')
const SLOT_EXPORT = 'memoryVaultPeer'

/**
 * The Vault provider's code (src/main/adapters/memory/memory-vault-module-file.ts), which only a
 * person who chose an Obsidian vault in Settings > Memory uses. better-sqlite3 and the modules of
 * OpenWaggle's own that hold state or bring Effect with them are handed over by the main bundle.
 */
export const MEMORY_VAULT_LAZY_MODULE: MainLazyModule = {
  entry: path.resolve('src/main/adapters/memory/memory-vault-module-entry.ts'),
  fileName: MEMORY_VAULT_MODULE_FILE_NAME,
  external: [],
  peers: { packages: MEMORY_VAULT_PEER_PACKAGES, slot: SLOT, slotExport: SLOT_EXPORT },
  owns: [],
  plugins: [
    peerFilesPlugin(MEMORY_VAULT_MODULE_FILE_NAME, {
      files: MEMORY_VAULT_PEER_FILES,
      slot: SLOT,
      slotExport: SLOT_EXPORT,
    }),
  ],
}
