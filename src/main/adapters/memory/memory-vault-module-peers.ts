import type { MemoryVaultPeerName, MemoryVaultPeers } from './memory-vault-module-file'

/**
 * The peers of the emitted Vault provider module, held from when the main bundle hands them
 * over (`loadMemoryVaultModule`) for the file's imports of them. The build resolves each of those
 * imports to a stand-in that reads its module here (scripts/vite/main-lazy-modules.ts).
 */
let provided: MemoryVaultPeers | null = null

export function provideMemoryVaultPeers(peers: MemoryVaultPeers) {
  provided = peers
}

/** One peer's module. Throws before `provideMemoryVaultPeers`: nothing may import one then. */
export function memoryVaultPeer(name: MemoryVaultPeerName) {
  if (provided === null) {
    throw new Error(
      `The Vault provider module imported ${name} before the main bundle handed it over.`,
    )
  }
  return provided[name]
}
