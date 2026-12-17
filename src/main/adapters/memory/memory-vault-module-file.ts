/**
 * The Vault provider's place in a built app (#622 decision 24). Only a person who chose an
 * Obsidian vault in Settings > Memory needs its code: the page reader and writer, the SQLite search
 * index and meaning search. The main build keeps it out of the main bundle, which the desktop app,
 * the Session Host and every CLI command read and compile at startup, and emits it to this file
 * beside it (scripts/vite/memory-vault-lazy-module.ts). The Host requires it at the first Memory
 * operation that finds `memoryProvider` set to `vault` (memory-vault.ts).
 *
 * The file holds the Vault provider's own modules and the pure helpers they import. What would
 * bring a second copy of something the main bundle holds is handed over instead: better-sqlite3,
 * and the modules of OpenWaggle's own that hold state (the platform services, the logger) or
 * import Effect, yaml or Schema (handing Effect's modules themselves would make the main bundle
 * keep every export of each, about 30 KiB for `effect/Effect` and `effect/Option` alone).
 *
 * The build scripts import this module, so it imports nothing.
 */
export const MEMORY_VAULT_MODULE_FILE_NAME = 'memory-vault-module.js'

/** Packages the main bundle hands the file instead of bundling them twice. */
export const MEMORY_VAULT_PEER_PACKAGES = ['better-sqlite3'] as const

/** OpenWaggle's own modules the main bundle hands the file, by their path in the repository. */
export const MEMORY_VAULT_PEER_FILES = [
  'src/main/adapters/filesystem/real-path-as-stored.ts',
  'src/main/adapters/mcp/process-file-lock.ts',
  'src/main/adapters/memory/comb-frontmatter-edit.ts',
  'src/main/adapters/memory/comb-note-file.ts',
  'src/main/adapters/memory/vault-rows.ts',
  'src/main/adapters/platform-file-access.ts',
  'src/main/domain/memory/note.ts',
  'src/main/logger.ts',
  'src/main/platform/platform-file-errors.ts',
  'src/main/platform/platform-services.ts',
  'src/main/ports/memory-provider.ts',
] as const

export type MemoryVaultPeerName =
  | (typeof MEMORY_VAULT_PEER_PACKAGES)[number]
  | (typeof MEMORY_VAULT_PEER_FILES)[number]

/** Each peer's module, as the main bundle imported it. */
export type MemoryVaultPeers = Readonly<Record<MemoryVaultPeerName, object>>
