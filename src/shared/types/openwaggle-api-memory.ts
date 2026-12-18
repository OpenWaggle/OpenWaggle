import type { IpcInvokeMethod } from './ipc-api-methods'

/** Renderer-facing Settings > Memory API (#622). */
export interface OpenWaggleMemoryApi {
  listMemoryNotes: IpcInvokeMethod<'memory:list-notes'>
  manageMemoryNotes: IpcInvokeMethod<'memory:manage-notes'>
  getMemoryActivityCounts: IpcInvokeMethod<'memory:activity-counts'>
  selectMemoryFolder: IpcInvokeMethod<'memory:select-folder'>
  getMemoryProviderNotesCount: IpcInvokeMethod<'memory:provider-notes-count'>
  copyMemoryNotes: IpcInvokeMethod<'memory:copy-notes'>
}
