import type { IpcInvokeMethod } from './ipc-api-methods'

/** The Memory page API the renderer calls (#622). */
export interface OpenWaggleMemoryApi {
  listMemoryNotes: IpcInvokeMethod<'memory:list-notes'>
  manageMemoryNotes: IpcInvokeMethod<'memory:manage-notes'>
  getMemoryActivityCounts: IpcInvokeMethod<'memory:activity-counts'>
  selectMemoryFolder: IpcInvokeMethod<'memory:select-folder'>
}
