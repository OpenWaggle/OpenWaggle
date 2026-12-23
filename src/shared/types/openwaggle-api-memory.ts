import type { IpcInvokeMethod } from './ipc-api-methods'

/** The Memory page API the renderer calls (#622). */
export interface OpenWaggleMemoryApi {
  listMemoryNotes: IpcInvokeMethod<'memory:list-notes'>
  manageMemoryNotes: IpcInvokeMethod<'memory:manage-notes'>
  openMemoryNoteLink: IpcInvokeMethod<'memory:open-note-link'>
  revokeMemoryNoteLinkScheme: IpcInvokeMethod<'memory:revoke-note-link-scheme'>
  getMemoryActivityCounts: IpcInvokeMethod<'memory:activity-counts'>
  selectMemoryFolder: IpcInvokeMethod<'memory:select-folder'>
  listMemoryProviders: IpcInvokeMethod<'memory:list-providers'>
  updateMemoryProviders: IpcInvokeMethod<'memory:update-providers'>
  countMemoryProviderNotes: IpcInvokeMethod<'memory:provider-notes-count'>
  copyMemoryNotes: IpcInvokeMethod<'memory:copy-notes'>
  listMemoryImportSources: IpcInvokeMethod<'memory:import-sources'>
  previewMemoryImport: IpcInvokeMethod<'memory:import-preview'>
  importMemoryNotes: IpcInvokeMethod<'memory:import-notes'>
  chooseMemoryImportFile: IpcInvokeMethod<'memory:choose-import-file'>
}
