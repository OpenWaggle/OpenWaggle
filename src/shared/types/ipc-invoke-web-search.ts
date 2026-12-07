import type { SaveWebSearchKeyInput } from './web-search'

/**
 * Settings > Web search keys (ADR 0077). The Session Host reads and writes the encrypted key store
 * (ADR 0079); a key is sent once, to be saved, and only the services that have one come back.
 */
export interface IpcWebSearchInvokeChannelMap {
  /** The services with a saved key. */
  'web-search:list-keys': { args: []; return: readonly string[] }
  'web-search:save-key': { args: [input: SaveWebSearchKeyInput]; return: readonly string[] }
  'web-search:remove-key': { args: [service: string]; return: readonly string[] }
}
