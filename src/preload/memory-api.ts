import { invoke } from './electron-transport'

/**
 * Settings > Memory (#622): the notes page, the copy on switch and the import from other tools the
 * Session Host serves, and the folder and file dialogs.
 */
export const memoryApi = {
  listMemoryNotes: invoke('memory:list-notes'),
  manageMemoryNotes: invoke('memory:manage-notes'),
  getMemoryActivityCounts: invoke('memory:activity-counts'),
  selectMemoryFolder: invoke('memory:select-folder'),
  getMemoryProviderNotesCount: invoke('memory:provider-notes-count'),
  copyMemoryNotes: invoke('memory:copy-notes'),
  listMemoryImportSources: invoke('memory:import-sources'),
  previewMemoryImport: invoke('memory:import-preview'),
  importMemoryNotes: invoke('memory:import-notes'),
  chooseMemoryImportFile: invoke('memory:choose-import-file'),
}
