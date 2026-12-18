import type { HostSecretImportItem, HostSecretImportResult } from '../schemas/host-secret-import'

export interface UnopenedHostSecrets {
  readonly webSearchKeys: readonly string[]
  readonly mcpSecrets: readonly string[]
}

/**
 * The desktop app's move of the Session Host's keychain-sealed secrets (ADR 0090). `import-sealed`
 * is a machine channel only the desktop app sends, never a window's.
 */
export interface IpcHostSecretsInvokeChannelMap {
  /**
   * The web search key services and MCP secret names the desktop app's move could not open: an
   * older version saved them, and Settings asks for each again. The window answers it from its own
   * record of the move.
   */
  'secrets:unopened': { args: []; return: UnopenedHostSecrets }
  'secrets:import-sealed': {
    args: [items: readonly HostSecretImportItem[]]
    return: readonly HostSecretImportResult[]
  }
}
