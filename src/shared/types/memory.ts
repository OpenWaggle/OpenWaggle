/**
 * Memory's shapes the renderer can read (#622): what a note tool's result records, so the
 * conversation shows a save from the real write, never from the agent's words, and the Memory
 * settings.
 */
import type { MEMORY_PROVIDER_CHOICES, NOTE_SECRET_KINDS } from '../constants/memory'

/** Whether a Note loads at the start of every Session, or is found by search when needed. */
export type NoteLoadKind = 'always' | 'on-demand'

/**
 * Every field of a Note as a tool result records it. A correction or removal takes the old text
 * out of the store completely (decision 23), so this record in the Session's transcript is what
 * Undo restores the old note from.
 */
export interface NoteRecord {
  readonly id: string
  readonly environmentId: string
  readonly text: string
  readonly details?: string
  readonly load: NoteLoadKind
  readonly expiresAt?: number
  readonly sourceSessionId?: string
  /** The other tool's file an imported note came from, such as "Hermes USER.md". */
  readonly importedFrom?: string
  readonly createdAt: number
  readonly updatedAt: number
  readonly generatedBy: 'agent' | 'user'
  /** When the person confirmed the note (OKF `verified`), so Undo and Restore keep it. */
  readonly confirmedByUserAt?: number
}

/**
 * The kinds of secret Memory removes from a note before it reaches a provider (#622 decision 6),
 * named so the conversation can say what was removed without ever showing it.
 */
export type NoteSecretKind = (typeof NOTE_SECRET_KINDS)[number]

/**
 * The details of a `save_note` result that saved a Note, or that the user declined when it waited
 * for their approval (#622 decision 15): a save, a correction or a removal.
 */
export type SavedNoteToolDetails =
  | {
      readonly kind: 'saved'
      readonly scope: 'personal' | 'project'
      readonly noteId: string
      readonly text: string
      readonly load: NoteLoadKind
      readonly expiresAt?: number
      /** The notes this save corrected or merged, as they were; absent for a plain save. */
      readonly replaced?: readonly NoteRecord[]
      /** The user approved the save, so the note is confirmed by them. */
      readonly confirmedByUser?: true
      /** The user edited the text before approving it. */
      readonly editedByUser?: true
      /** The kinds of secret removed from the note before it was saved; never their values. */
      readonly removedSecrets?: readonly NoteSecretKind[]
      /**
       * The saved note with every field, so Restore can save it again after Undo; absent in a result
       * recorded before it was kept.
       */
      readonly note?: NoteRecord
    }
  | {
      readonly kind: 'declined'
      /** What the agent asked for: a save (a correction included) or a removal. */
      readonly change: 'save' | 'remove'
      readonly scope: 'personal' | 'project'
      /** The note the agent asked to save, or the text of the notes it asked to remove. */
      readonly text: string
      /** The notes the declined change would have replaced or removed; absent for a plain save. */
      readonly noteIds?: readonly string[]
    }

/** The details of a `save_note` result that removed notes without saving one. */
export interface RemovedNotesToolDetails {
  readonly kind: 'removed'
  readonly scope: 'personal' | 'project'
  /** The removed notes, as they were. */
  readonly notes: readonly NoteRecord[]
  /** The user approved the removal. */
  readonly confirmedByUser?: true
}

export type SaveNoteToolDetails = SavedNoteToolDetails | RemovedNotesToolDetails

/**
 * A `save_note` change that wrote to the notes, so its row can undo it and restore it: a save, a
 * correction or a removal. A declined one changed nothing.
 */
export type NoteChange = Exclude<SaveNoteToolDetails, { readonly kind: 'declined' }>

/** One note a `search_notes` result found. */
export interface FoundNote {
  readonly scope: 'personal' | 'project'
  readonly noteId: string
  readonly text: string
  readonly load: NoteLoadKind
  /** The Session the note was saved from; absent for a note the person wrote in Settings. */
  readonly sourceSessionId?: string
  /** A page the user wrote in their vault, which the agent cannot change or remove (decision 24). */
  readonly readOnly?: true
  /** The part of a long page that matched, when the provider returns one. */
  readonly passage?: string
}

/** The details of a `search_notes` result. */
export interface SearchedNotesToolDetails {
  readonly kind: 'searched'
  readonly query: string
  readonly notes: readonly FoundNote[]
  /** The kinds of secret removed from the query before the search; never their values. */
  readonly removedSecrets?: readonly NoteSecretKind[]
}

/** What a note tool's result records for the conversation. */
export type NoteToolDetails = SaveNoteToolDetails | SearchedNotesToolDetails

/**
 * The always-loaded limit in tokens, applied to each set of notes separately (#622 decision 16).
 */
export type AlwaysLoadedLimit = 400 | 800 | 1600 | 3000

/** A project's two Memory switches (#622 decision 10); a missing one is its default. */
export interface ProjectMemorySettings {
  /** "Use my Personal notes here": on by default. */
  readonly usePersonalNotes?: boolean
  /** "Keep notes for this project": off by default. */
  readonly keepProjectNotes?: boolean
}

/**
 * The folders the user chose for Comb in Settings > Memory. A scope with none keeps its notes in
 * OpenWaggle's user data. Changing a folder does not move the notes already saved: the old folder
 * keeps them, and the new one starts with the notes it already holds.
 */
export interface MemoryCombFolders {
  /** The Personal notes folder, or null for the default. */
  readonly personal: string | null
  /** Each project's notes folder by project path; a project not listed uses the default. */
  readonly projects: Readonly<Record<string, string>>
}

/**
 * The one-time explanation of Memory inside the first saved row (#622 decision 20): the row it
 * stays with, by tool call, and whether the person dismissed it.
 */
export interface MemoryFirstSaveExplanation {
  readonly toolCallId: string
  readonly dismissed: boolean
}

export const DEFAULT_MEMORY_COMB_FOLDERS: MemoryCombFolders = { personal: null, projects: {} }

/** The active Memory provider (#622 decision 5): Comb by default, or the Vault provider. */
export type MemoryProviderChoice = (typeof MEMORY_PROVIDER_CHOICES)[number]

/**
 * The Vault provider's settings (#622 decision 24). Folders inside the vault are relative to its
 * root, with `/` between names. The provider reads them at each operation, so a change applies to
 * the next one; changing a folder moves no page.
 */
export interface MemoryVaultSettings {
  /** The vault's folder, a full path; null until the user picks one, which leaves it unavailable. */
  readonly folder: string | null
  /** Where the agent writes its own pages, `OpenWaggle` by default. */
  readonly agentFolder: string
  /** Folders the user left out: never read, never searched. */
  readonly excludedFolders: readonly string[]
  /**
   * Each project's notes folder by project path (stage 7); a project not listed uses
   * `<agentFolder>/Projects/<project name>`.
   */
  readonly projects: Readonly<Record<string, string>>
}

/** The folder at the vault's root the agent writes its own pages in, unless the user picks one. */
export const DEFAULT_MEMORY_VAULT_AGENT_FOLDER = 'OpenWaggle'

export const DEFAULT_MEMORY_VAULT_SETTINGS: MemoryVaultSettings = {
  folder: null,
  agentFolder: DEFAULT_MEMORY_VAULT_AGENT_FOLDER,
  excludedFolders: [],
  projects: {},
}

/** Who made a change to a note, as far as the note says. */
export type NoteChangeOrigin =
  | { readonly kind: 'session'; readonly sessionId: string }
  | { readonly kind: 'settings' }
  /** A removed note: the store does not record who removed it. */
  | { readonly kind: 'unknown' }

/** A note an update names, as it is after the change (as it was, for a removed one). */
export interface NoteChangeEntry {
  readonly noteId: string
  readonly scope: 'personal' | 'project'
  readonly text: string
  readonly origin: NoteChangeOrigin
}

export interface ChangedNoteEntry extends NoteChangeEntry {
  readonly previousText: string
}

/**
 * A change to the notes an open Session reads, made after its opening was fixed: in another
 * Session or in Settings (#622 decision 3). The conversation shows it where it arrived, as the
 * divider "Notes changed in another Chat · 1 added".
 */
export interface NotesChangedUpdate {
  readonly kind: 'notes-changed'
  readonly updateId: string
  readonly added: readonly NoteChangeEntry[]
  readonly changed: readonly ChangedNoteEntry[]
  /** Deleted, replaced by a correction, or set to load on demand. */
  readonly removed: readonly NoteChangeEntry[]
  readonly counts: {
    readonly added: number
    readonly changed: number
    readonly removed: number
  }
}

/** The `details` of the hidden conversation message that delivered note updates. */
export interface NotesChangedMessageDetails {
  readonly updateIds: readonly string[]
  readonly updates: readonly NotesChangedUpdate[]
}

/**
 * How many always-loaded notes of one set an opening holds, and how many it left out because they
 * pass the always-loaded limit (#622 decision 16).
 */
export interface MemoryOpeningSetCount {
  readonly scope: 'personal' | 'project'
  readonly loaded: number
  readonly overLimit: number
}

/** A note an opening listed, as the conversation's "notes loaded" line shows it. */
export interface LoadedNoteEntry {
  readonly scope: 'personal' | 'project'
  readonly noteId: string
  readonly text: string
}

/**
 * What a Session's transcript shows of Memory besides the note tools (#622 decision 20): the notes
 * a Run's opening loaded, a change to them delivered from elsewhere, or a Run that could not reach
 * Memory. The Host reads it from the entries Memory keeps in the Session's Pi file.
 */
export type MemoryTranscriptMarker =
  | {
      readonly kind: 'loaded'
      readonly notes: readonly LoadedNoteEntry[]
      readonly sets: readonly MemoryOpeningSetCount[]
    }
  | { readonly kind: 'changed'; readonly updates: readonly NotesChangedUpdate[] }
  | {
      readonly kind: 'unavailable'
      /** Why, as the provider said it: "The notes folder … does not exist." */
      readonly reason: string
      /** The Session kept the notes it opened with; only saving and searching failed. */
      readonly openingKept: boolean
    }

/**
 * Where a `save_note` change stands now, for its row in the conversation: `applied` (Undo can
 * reverse it), `undone` (Restore can make it again), `replaced` (a later correction, in this
 * Session or another, replaced the notes it wrote, so neither applies), `changed` (the notes
 * changed since in another Session or in Settings, so neither applies) or `unavailable` (Memory
 * cannot be read now).
 */
export type NoteChangeState = 'applied' | 'undone' | 'replaced' | 'changed' | 'unavailable'

/** A `save_note` change the user undoes or restores from its row in a Session's conversation. */
export interface NoteChangeReference {
  readonly sessionId: string
  /** The row's `save_note` tool call, which tells this change from any other. */
  readonly toolCallId: string
  readonly change: NoteChange
}

export interface RevertNoteChangeInput extends NoteChangeReference {
  /** `undo` reverses an applied change; `restore` makes an undone one again. */
  readonly action: 'undo' | 'restore'
}

/** What an Undo or Restore did: the change's state after it, and why when nothing changed. */
export interface RevertNoteChangeResult {
  readonly state: NoteChangeState
  /** A quiet sentence for the row when the change could not be undone or restored. */
  readonly message?: string
}

/**
 * A note one Session saved, as the confirmation for deleting that Session lists it (#622
 * decision 9). Deleting the Session keeps it unless the person asks for it to go too.
 */
export interface SessionSavedNote {
  readonly sessionId: string
  readonly noteId: string
  readonly scope: 'personal' | 'project'
  readonly text: string
}

/** What deleting the notes of deleted Sessions did, when the person asked for it. */
export interface SavedNotesDeletion {
  readonly deleted: number
  /** Why some notes were kept: the notes store could not be reached, or refused. */
  readonly failure?: string
}

/**
 * Where a note came from, for its "From …" line: a Session still there, or one deleted since, whose
 * note then reads "From a deleted Chat" (#622 decision 20). A note the person wrote in Settings has
 * no source Session.
 */
export type NoteSource =
  | {
      readonly kind: 'session'
      readonly sessionId: string
      readonly title: string
      /** A Chat rather than a Session in a project, which the line names. */
      readonly chat: boolean
    }
  | { readonly kind: 'deleted-session'; readonly sessionId: string }
