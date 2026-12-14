import type { IpcInvokeMethod } from './ipc-api-methods'

/** Renderer-facing Settings > Web search keys (ADR 0077). A saved key is never read back. */
export interface OpenWaggleWebSearchApi {
  listWebSearchKeys: IpcInvokeMethod<'web-search:list-keys'>
  saveWebSearchKey: IpcInvokeMethod<'web-search:save-key'>
  removeWebSearchKey: IpcInvokeMethod<'web-search:remove-key'>
  /** Web search keys and MCP secrets an older version saved that must be entered again. */
  listUnopenedSecrets: IpcInvokeMethod<'secrets:unopened'>
}
