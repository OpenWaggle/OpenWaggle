/**
 * The emitted Vault provider module (memory-vault-module-file.ts): the provider's code in a file of
 * its own beside the main bundle. Nothing of it runs when the file loads. Its modules start when
 * `loadMemoryVault` imports them, after the peers are in place.
 */
import type { MemoryVaultModule } from './memory-vault-module-contract'
import { provideMemoryVaultPeers } from './memory-vault-module-peers'

export const loadMemoryVault: MemoryVaultModule['loadMemoryVault'] = async (peers) => {
  provideMemoryVaultPeers(peers)
  return import('./memory-vault-code')
}
