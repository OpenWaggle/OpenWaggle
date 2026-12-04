import type { IpcInvokeMethod } from './ipc-api-methods'

/** Renderer-facing Settings > Web search keys (ADR 0076). A saved key is never read back. */
export interface OpenWaggleWebSearchApi {
  listWebSearchKeys: IpcInvokeMethod<'web-search:list-keys'>
  saveWebSearchKey: IpcInvokeMethod<'web-search:save-key'>
  removeWebSearchKey: IpcInvokeMethod<'web-search:remove-key'>
}
