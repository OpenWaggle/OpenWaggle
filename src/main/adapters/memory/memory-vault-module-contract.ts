import type * as MemoryVaultCodeModule from './memory-vault-code'
import type { MemoryVaultPeers } from './memory-vault-module-file'

/** What the Host reads from the Vault provider's code. */
export type MemoryVaultCode = typeof MemoryVaultCodeModule

/** What the emitted Vault provider module exports (memory-vault-module-entry.ts). */
export interface MemoryVaultModule {
  readonly loadMemoryVault: (peers: MemoryVaultPeers) => Promise<MemoryVaultCode>
}
