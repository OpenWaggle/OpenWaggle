import { type SaveWebSearchKeyInput, webSearchKeyField } from '@shared/types/web-search'
import { appPaths } from '../../host-shell/app-paths'
import { createLogger } from '../../logger'
import { HOST_SEALED_FILE_NAMES } from '../secrets/host-sealed-files'
import { liveHostSecretSealing } from '../secrets/host-secret-sealing'
import { keychainAnswer } from '../mcp/credentials/mcp-oauth-keychain'
import { createEncryptedMcpSecretVault } from '../mcp/encrypted-mcp-secret-vault-service'
import type { McpVaultEncryption } from '../mcp/mcp-vault-encryption'
import { platformPath } from '../../platform/platform-services'

const logger = createLogger('web-search/keys')

/**
 * The keychain as a Run's start reads it: once a call has not answered in time, later calls fail at
 * once until it answers, as MCP sign-ins do and with their record of such a call, since it is the
 * same keychain (mcp-oauth-keychain.ts). A keychain that does not answer then holds up one Run's
 * start rather than each. Saving a key still waits for it.
 */
function keychainForRunStart(encryption: McpVaultEncryption) {
  return {
    isAsyncEncryptionAvailable: () =>
      keychainAnswer(encryption, (keychain) => keychain.isAsyncEncryptionAvailable()),
    encryptStringAsync: (value, name) =>
      keychainAnswer(encryption, (keychain) => keychain.encryptStringAsync(value, name)),
    decryptStringAsync: (value, name) =>
      keychainAnswer(encryption, (keychain) => keychain.decryptStringAsync(value, name)),
  } satisfies McpVaultEncryption
}

/**
 * Settings > Web search keys (ADR 0077), by service id: OpenWaggle's encrypted secret store, the
 * one MCP secrets use (sealed with the Session Host's key, ADR 0090), in a file of its
 * own so an MCP configuration cannot name them. A key is never read back for display; only the
 * Session Host reads keys, to hand them to the web search fork.
 */
export function createWebSearchKeyStore(
  filePath: string,
  encryption: McpVaultEncryption = liveHostSecretSealing.webSearchKeys,
) {
  const vault = createEncryptedMcpSecretVault(filePath, encryption)
  /** The same file, read for a Run's start; resolving a key keeps no state. */
  const runStartVault = createEncryptedMcpSecretVault(filePath, keychainForRunStart(encryption))
  /** Keys read from the keychain, kept until the key is saved again or removed. */
  const opened = new Map<string, { readonly savedAt: number; readonly value: string }>()

  async function savedServices() {
    return (await vault.list()).map((entry) => entry.name)
  }

  return {
    savedServices,
    async save(input: SaveWebSearchKeyInput) {
      if (!webSearchKeyField(input.service)) {
        throw new Error(`${input.service} does not take a key.`)
      }
      const key = input.key.trim()
      if (key.length === 0) throw new Error('A web search key cannot be empty.')
      await vault.set(input.service, key)
      opened.delete(input.service)
      return savedServices()
    },
    /**
     * Saves a key the desktop app moved from the keychain-sealed store (ADR 0090), unless one was
     * saved for the service since: true when it saved it. With `replaceUnchangedSince`, it
     * replaces one not saved again since then (the vault's `importSecret`).
     */
    async importKey(service: string, key: string, replaceUnchangedSince?: number) {
      const imported = await vault.importSecret(service, key, replaceUnchangedSince)
      if (imported) opened.delete(service)
      return imported
    },
    async remove(service: string) {
      await vault.remove(service)
      opened.delete(service)
      return savedServices()
    },
    /**
     * Every saved key by service id, reading from the keychain only the ones saved since. A key the
     * keychain does not open is left out, and the others are still handed over.
     */
    async keys() {
      const saved = await vault.list()
      const read = await Promise.all(
        saved.map(async (entry) => {
          const known = opened.get(entry.name)
          if (known?.savedAt === entry.updatedAt) return { service: entry.name, ...known }
          try {
            const value = await runStartVault.resolve(entry.name)
            return { service: entry.name, savedAt: entry.updatedAt, value }
          } catch (error) {
            logger.warn('Could not read a web search key; searching without it', {
              service: entry.name,
              error: String(error),
            })
            return null
          }
        }),
      )
      opened.clear()
      const keys: Record<string, string> = {}
      for (const entry of read) {
        if (entry === null) continue
        opened.set(entry.service, { savedAt: entry.savedAt, value: entry.value })
        keys[entry.service] = entry.value
      }
      return keys
    },
  }
}

export type WebSearchKeyStore = ReturnType<typeof createWebSearchKeyStore>

let liveStore: WebSearchKeyStore | undefined

/** This build's web search keys, in its user data next to its MCP state (ADR 0032). */
export function webSearchKeyStore() {
  liveStore ??= createWebSearchKeyStore(
    platformPath().join(appPaths.userData(), HOST_SEALED_FILE_NAMES.webSearchKeys),
  )
  return liveStore
}
