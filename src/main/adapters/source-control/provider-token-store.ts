import {
  SOURCE_CONTROL_PROVIDER_IDS,
  type SourceControlProviderId,
} from '@shared/types/change-request'
import { isSourceControlHostName, sourceControlHostKey } from '@shared/types/source-control'
import { appPaths } from '../../host-shell/app-paths'
import { platformPath } from '../../platform/platform-services'
import { McpVaultError } from '../../ports/mcp-errors'
import type { ProviderTokenStore, SavedProviderToken } from '../../ports/provider-token-store'
import { createEncryptedMcpSecretVault } from '../mcp/encrypted-mcp-secret-vault-service'
import type { McpVaultEncryption } from '../mcp/mcp-vault-encryption'
import { HOST_SEALED_FILE_NAMES } from '../secrets/host-sealed-files'
import { liveHostSecretSealing } from '../secrets/host-secret-sealing'

/**
 * A host's port joins it with two dots, which no host name holds: `ghe.example.com:8443` is saved
 * as `github.ghe.example.com..8443`, a name the encrypted store accepts.
 */
const PORT_SEPARATOR = '..'

/** The longest name the encrypted store gives an entry. */
const MAX_ENTRY_NAME_LENGTH = 128

/** The entry of a host's token; null when the host is too long for any entry to hold it. */
function entryName(provider: SourceControlProviderId, host: string) {
  const key = sourceControlHostKey(host)
  if (!isSourceControlHostName(key)) {
    throw new Error('A token can only be saved for a host name.')
  }
  const name = `${provider}.${key.replace(':', PORT_SEPARATOR)}`
  return name.length <= MAX_ENTRY_NAME_LENGTH ? name : null
}

function savableEntryName(provider: SourceControlProviderId, host: string) {
  const name = entryName(provider, host)
  if (name !== null) return name
  const longest = MAX_ENTRY_NAME_LENGTH - provider.length - 1
  throw new Error(
    `A token cannot be saved for this host: OpenWaggle saves tokens only for host names of up to ${longest} characters.`,
  )
}

function isProvider(value: string): value is SourceControlProviderId {
  return SOURCE_CONTROL_PROVIDER_IDS.some((provider) => provider === value)
}

function savedToken(name: string, savedAt: number) {
  const separator = name.indexOf('.')
  const provider = name.slice(0, separator)
  const host = name.slice(separator + 1).replace(PORT_SEPARATOR, ':')
  if (separator < 1 || !isProvider(provider) || !isSourceControlHostName(host)) return []
  const token: SavedProviderToken = { provider, host, savedAt }
  return [token]
}

/**
 * Tokens saved in Settings > Connections > Source control (ADR 0098), in OpenWaggle's encrypted
 * secret store sealed with the Session Host's key (ADR 0090), in a file of their own so an MCP
 * configuration cannot name them. A token is never read back for display.
 */
export function createProviderTokenStore(
  filePath: string,
  encryption: McpVaultEncryption = liveHostSecretSealing.sourceControlTokens,
) {
  const vault = createEncryptedMcpSecretVault(filePath, encryption)
  const store: ProviderTokenStore = {
    list: async () =>
      (await vault.list()).flatMap((entry) => savedToken(entry.name, entry.updatedAt)),
    read: async (provider, host) => {
      const name = entryName(provider, host)
      // No token can be saved for a host this long, so none is.
      if (name === null) return null
      try {
        return await vault.resolve(name)
      } catch (error) {
        if (error instanceof McpVaultError && error.reason === 'secret-not-found') return null
        throw error
      }
    },
    save: async (provider, host, token) => {
      const value = token.trim()
      if (value.length === 0) throw new Error('A token cannot be empty.')
      await vault.set(savableEntryName(provider, host), value)
    },
    remove: async (provider, host) => {
      const name = entryName(provider, host)
      if (name !== null) await vault.remove(name)
    },
  }
  return store
}

let liveStore: ProviderTokenStore | undefined

/** This profile's saved source-control tokens, in its user data beside its other Host secrets. */
export function providerTokenStore() {
  liveStore ??= createProviderTokenStore(
    platformPath().join(appPaths.userData(), HOST_SEALED_FILE_NAMES.sourceControlTokens),
  )
  return liveStore
}
