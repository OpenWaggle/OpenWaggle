import type {
  MemoryActivityCounts,
  MemoryFolderPurpose,
  MemoryNotesCommand,
  MemoryNotesCommandResult,
  MemoryNotesCopyReport,
  MemoryNotesCopyRequest,
  MemoryNotesPage,
  MemoryNotesScope,
  MemoryProviderNotesCount,
} from './memory-notes-page'
import type {
  MemoryImportFile,
  MemoryImportPreview,
  MemoryImportPreviewRequest,
  MemoryImportSource,
  MemoryNotesImportReport,
  MemoryNotesImportRequest,
} from './memory-note-import'
import type { MemoryProviderChoice } from './memory'

/** Settings > Memory (#622 decision 20): the notes page, served by the Session Host. */
export interface IpcMemoryInvokeChannelMap {
  /** One set of notes, grouped as the page lists them, with Comb's folder for it. */
  'memory:list-notes': { args: [scope: MemoryNotesScope]; return: MemoryNotesPage }
  /** Edit, pin or unpin, delete, restore, delete the expired, or move a note. */
  'memory:manage-notes': { args: [command: MemoryNotesCommand]; return: MemoryNotesCommandResult }
  /** The local counts of the last 30 days (#622 decision 18). */
  'memory:activity-counts': { args: []; return: MemoryActivityCounts }
  /** How many notes a copy from this provider would take, for the switch dialog (#622 decision 5). */
  'memory:provider-notes-count': {
    args: [provider: MemoryProviderChoice]
    return: MemoryProviderNotesCount
  }
  /** Copies every note of one provider into another; Settings switches after it. */
  'memory:copy-notes': { args: [request: MemoryNotesCopyRequest]; return: MemoryNotesCopyReport }
  /**
   * The desktop app's folder dialog for Comb's folder, the vault or a folder inside it: the chosen
   * folder, or null. It runs in the window, like every native dialog; Settings saves the choice.
   */
  'memory:select-folder': { args: [purpose?: MemoryFolderPurpose]; return: string | null }
  /** Other tools' memory files on the Host's computer: Hermes and OpenClaw (#622 slice 16). */
  'memory:import-sources': {
    args: []
    return: { readonly sources: readonly MemoryImportSource[] }
  }
  /** One file split into draft notes for the review; nothing is saved. */
  'memory:import-preview': {
    args: [request: MemoryImportPreviewRequest]
    return: MemoryImportPreview
  }
  /** Imports the notes the person ticked into Personal notes. */
  'memory:import-notes': {
    args: [request: MemoryNotesImportRequest]
    return: MemoryNotesImportReport
  }
  /**
   * The window's file dialog for a Markdown file to import, read on the person's computer: its
   * name and text, or null when they cancel.
   */
  'memory:choose-import-file': { args: []; return: MemoryImportFile | null }
}
