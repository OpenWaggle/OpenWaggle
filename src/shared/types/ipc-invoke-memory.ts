import type {
  MemoryActivityCounts,
  MemoryNotesCommand,
  MemoryNotesCommandResult,
  MemoryNotesPage,
  MemoryNotesScope,
} from './memory-notes-page'

/** Settings > Memory (#622 decision 20): the notes page, served by the Session Host. */
export interface IpcMemoryInvokeChannelMap {
  /** One set of notes, grouped as the page lists them, with Comb's folder for it. */
  'memory:list-notes': { args: [scope: MemoryNotesScope]; return: MemoryNotesPage }
  /** Edit, pin or unpin, delete, restore, delete the expired, or move a note. */
  'memory:manage-notes': { args: [command: MemoryNotesCommand]; return: MemoryNotesCommandResult }
  /** The local counts of the last 30 days (#622 decision 18). */
  'memory:activity-counts': { args: []; return: MemoryActivityCounts }
  /**
   * The desktop app's folder dialog for Comb's folder: the chosen folder, or null. It runs in the
   * window, like every native dialog; Settings saves the choice.
   */
  'memory:select-folder': { args: []; return: string | null }
}
