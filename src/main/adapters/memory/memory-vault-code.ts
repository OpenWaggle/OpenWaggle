/**
 * What the Vault provider's code gives the main bundle: from the file the main build emits in a
 * built app (memory-vault-module-file.ts), or from the source under test (memory-vault.ts).
 */
export { createVaultIndexes } from './vault-indexes'
export { agentFolderOf, vaultLayout } from './vault-layout'
export { createVaultOperations } from './vault-operations'
