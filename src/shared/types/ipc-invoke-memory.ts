import type {
  MemoryImportFile,
  MemoryImportPreview,
  MemoryImportPreviewRequest,
  MemoryImportSource,
  MemoryNotesImportReport,
  MemoryNotesImportRequest,
} from './memory-note-import'
import type {
  MemoryActivityCounts,
  MemoryNoteLinkDecision,
  MemoryNoteLinkRequest,
  MemoryNoteLinkResult,
  MemoryNoteLinkRevokeRequest,
  MemoryNoteLinkRevokeResult,
  MemoryNotesCommand,
  MemoryNotesCommandResult,
  MemoryNotesCopyReport,
  MemoryNotesCopyRequest,
  MemoryNotesPage,
  MemoryNotesScope,
  MemoryProviderNotesCount,
} from './memory-notes-page'
import type {
  MemoryProvidersPage,
  MemoryProvidersUpdate,
  MemoryProvidersUpdateResult,
} from './memory-providers'

/** The Memory page (#622 decision 20): the notes page, served by the Session Host. */
export interface IpcMemoryInvokeChannelMap {
  /** One set of notes, grouped as the page lists them, with Comb's folder for it. */
  'memory:list-notes': { args: [scope: MemoryNotesScope]; return: MemoryNotesPage }
  /** Edit, pin or unpin, delete, restore, delete the expired, or move a note. */
  'memory:manage-notes': { args: [command: MemoryNotesCommand]; return: MemoryNotesCommandResult }
  /**
   * The Session Host's decision on a note's link (Q53): the note's link to open, the one-time
   * question to ask, or why it stays closed. Only the window calls it, from `memory:open-note-link`.
   */
  'memory:resolve-note-link': {
    args: [request: MemoryNoteLinkRequest]
    return: MemoryNoteLinkDecision
  }
  /**
   * Take back the person's Allow of one note link scheme for one extension (Q53). The Host is the
   * only writer of the Allows; `settings:update` cannot change them.
   */
  'memory:revoke-note-link-scheme': {
    args: [request: MemoryNoteLinkRevokeRequest]
    return: MemoryNoteLinkRevokeResult
  }
  /**
   * Opens a note's link where it is kept: the window asks the Host, checks the scheme again and
   * opens the link itself. The renderer never hands it a URL.
   */
  'memory:open-note-link': { args: [request: MemoryNoteLinkRequest]; return: MemoryNoteLinkResult }
  /** The local counts of the last 30 days (#622 decision 18). */
  'memory:activity-counts': { args: []; return: MemoryActivityCounts }
  /**
   * The desktop app's folder dialog for Comb's folder: the chosen folder, or null. It runs in the
   * window, like every native dialog; Settings saves the choice.
   */
  'memory:select-folder': { args: []; return: string | null }
  /**
   * Comb and the extension Memory providers, which are on and where new notes go (ADR 0097,
   * revision 40).
   */
  'memory:list-providers': { args: []; return: MemoryProvidersPage }
  /** Turns a provider on or off, or saves new notes to another (revision 40). */
  'memory:update-providers': {
    args: [update: MemoryProvidersUpdate]
    return: MemoryProvidersUpdateResult
  }
  /** How many Personal notes a copy from this provider would take, by provider key. */
  'memory:provider-notes-count': { args: [providerKey: string]; return: MemoryProviderNotesCount }
  /** Copies one provider's Personal notes into another; the originals stay. */
  'memory:copy-notes': { args: [request: MemoryNotesCopyRequest]; return: MemoryNotesCopyReport }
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
  /** Imports the notes the person ticked into where new notes are saved. */
  'memory:import-notes': {
    args: [request: MemoryNotesImportRequest]
    return: MemoryNotesImportReport
  }
  /**
   * The window's file dialog for a Markdown file to import, read on the person's computer: its
   * name and text, or null when they cancel. The window's own, not a Host channel.
   */
  'memory:choose-import-file': { args: []; return: MemoryImportFile | null }
}
