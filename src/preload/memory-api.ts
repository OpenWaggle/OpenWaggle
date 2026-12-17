import { invoke } from './electron-transport'

/** Settings > Memory (#622): the notes page the Session Host serves, and the folder dialog. */
export const memoryApi = {
  listMemoryNotes: invoke('memory:list-notes'),
  manageMemoryNotes: invoke('memory:manage-notes'),
  getMemoryActivityCounts: invoke('memory:activity-counts'),
  selectMemoryFolder: invoke('memory:select-folder'),
}
