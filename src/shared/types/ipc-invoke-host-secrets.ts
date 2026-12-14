import type { HostSecretImportItem, HostSecretImportResult } from '../schemas/host-secret-import'

/**
 * The desktop app's move of the Session Host's keychain-sealed secrets (ADR 0084): a machine
 * channel only the desktop app sends, never a window's.
 */
export interface IpcHostSecretsInvokeChannelMap {
  'secrets:import-sealed': {
    args: [items: readonly HostSecretImportItem[]]
    return: readonly HostSecretImportResult[]
  }
}
