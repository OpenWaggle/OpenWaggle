import { invoke } from './electron-transport'

/**
 * Settings > Memory (#622): the notes page and the copy on switch the Session Host serves, and the
 * folder dialog.
 */
export const memoryApi = {
  listMemoryNotes: invoke('memory:list-notes'),
  manageMemoryNotes: invoke('memory:manage-notes'),
  getMemoryActivityCounts: invoke('memory:activity-counts'),
  selectMemoryFolder: invoke('memory:select-folder'),
  getMemoryProviderNotesCount: invoke('memory:provider-notes-count'),
  copyMemoryNotes: invoke('memory:copy-notes'),
}
