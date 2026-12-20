import { invoke } from './electron-transport'

/** The Memory page (#622): the notes page the Session Host serves, and the folder dialog. */
export const memoryApi = {
  listMemoryNotes: invoke('memory:list-notes'),
  manageMemoryNotes: invoke('memory:manage-notes'),
  getMemoryActivityCounts: invoke('memory:activity-counts'),
  selectMemoryFolder: invoke('memory:select-folder'),
}
