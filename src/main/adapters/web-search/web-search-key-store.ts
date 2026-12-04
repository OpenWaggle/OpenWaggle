import path from 'node:path'
import { type SaveWebSearchKeyInput, webSearchKeyField } from '@shared/types/web-search'
import { appPaths } from '../../desktop-shell/app-paths'
import { secureStorage } from '../../desktop-shell/secure-storage'
import { createLogger } from '../../logger'
import { createEncryptedMcpSecretVault } from '../mcp/encrypted-mcp-secret-vault-service'
import type { McpVaultEncryption } from '../mcp/mcp-vault-encryption'

const logger = createLogger('web-search/keys')

/**
 * Settings > Web search keys (ADR 0076), by service id: OpenWaggle's encrypted secret store, the
 * one MCP secrets use (Electron's safeStorage through the SecureStorage port), in a file of its
 * own so an MCP configuration cannot name them. A key is never read back for display; only the
 * Session Host reads keys, to hand them to the web search fork.
 */
export function createWebSearchKeyStore(
  filePath: string,
  encryption: McpVaultEncryption = secureStorage,
) {
  const vault = createEncryptedMcpSecretVault(filePath, encryption)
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
            const value = await vault.resolve(entry.name)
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
  liveStore ??= createWebSearchKeyStore(path.join(appPaths.userData(), 'web-search-keys.json'))
  return liveStore
}
