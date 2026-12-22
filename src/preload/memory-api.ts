import { invoke } from './electron-transport'

/**
 * The Memory page (#622, ADR 0097): the notes page, the providers, copy and import the Session Host
 * serves, and the window's folder and import file dialogs.
 */
export const memoryApi = {
  listMemoryNotes: invoke('memory:list-notes'),
  manageMemoryNotes: invoke('memory:manage-notes'),
  getMemoryActivityCounts: invoke('memory:activity-counts'),
  selectMemoryFolder: invoke('memory:select-folder'),
  listMemoryProviders: invoke('memory:list-providers'),
  updateMemoryProviders: invoke('memory:update-providers'),
  countMemoryProviderNotes: invoke('memory:provider-notes-count'),
  copyMemoryNotes: invoke('memory:copy-notes'),
  listMemoryImportSources: invoke('memory:import-sources'),
  previewMemoryImport: invoke('memory:import-preview'),
  importMemoryNotes: invoke('memory:import-notes'),
  chooseMemoryImportFile: invoke('memory:choose-import-file'),
}
