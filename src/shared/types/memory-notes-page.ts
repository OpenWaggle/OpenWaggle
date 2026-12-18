/**
 * Settings > Memory's notes page (#622 decisions 16, 18, 20, 21 and 23): what the Session Host
 * sends the page for one set of notes, the changes the page asks for, and the local counts of the
 * last 30 days.
 */
import type {
  AlwaysLoadedLimit,
  MemoryProviderChoice,
  NoteLoadKind,
  NoteRecord,
  NoteSource,
} from './memory'

/** Which set of notes the page shows: Personal notes, or one project's notes. */
export type MemoryNotesScope =
  | { readonly kind: 'personal' }
  | { readonly kind: 'project'; readonly projectPath: string }

/**
 * Where a note came from, as the page links it: the Session it was saved from, one deleted since
 * ("From a deleted Chat"), or `none` when the person wrote it in Settings or it names no Session.
 */
export type MemoryNoteSource = { readonly kind: 'none' } | NoteSource

/** One note as the page lists it. */
export interface MemoryNoteView extends NoteRecord {
  /** OpenWaggle's estimate of the tokens the note takes in a Session's opening. */
  readonly tokens: number
  /**
   * An always-loaded note the limit leaves out: Sessions load the pinned notes in order up to the
   * limit (decision 16), so this one is not loaded until notes before it are unpinned or shortened.
   */
  readonly overLimit?: true
  readonly source: MemoryNoteSource
  /**
   * A page the user wrote in their vault (#622 decision 24): the page shows it without Edit and
   * Delete, and Pin and Unpin set or clear its `openwaggle: always`.
   */
  readonly readOnly?: true
  /** The folder such a page is in, such as `Journal`; absent at the top of the vault. */
  readonly pageFolder?: string
}

/** The always-loaded notes in effect, with the meter's numbers. */
export interface MemoryAlwaysLoadedGroup {
  readonly notes: readonly MemoryNoteView[]
  /** What they take together, by OpenWaggle's estimate of 3 characters per token. */
  readonly tokens: number
  readonly limitTokens: AlwaysLoadedLimit
  /** How many of them the limit leaves out of every Session's opening. */
  readonly overLimit: number
}

/** Comb's folder for the set: the default in OpenWaggle's data, or one the person chose. */
export interface MemoryStoreFolderView {
  readonly path: string
  readonly chosen: boolean
}

export type MemoryNotesPage =
  | {
      readonly kind: 'loaded'
      readonly scope: MemoryNotesScope
      readonly folder: MemoryStoreFolderView | null
      readonly alwaysLoaded: MemoryAlwaysLoadedGroup
      readonly onDemand: readonly MemoryNoteView[]
      /** Notes whose `until` has passed: kept, never loaded or found, until deleted (decision 23). */
      readonly expired: readonly MemoryNoteView[]
    }
  | {
      /** The store cannot be read now, such as a chosen folder on a missing drive. */
      readonly kind: 'unavailable'
      readonly scope: MemoryNotesScope
      readonly folder: MemoryStoreFolderView | null
      readonly reason: string
    }

/** What an edit does to the note's `until`. */
export type MemoryNoteUntilEdit =
  | { readonly kind: 'keep' }
  | { readonly kind: 'clear' }
  /** A date (2026-12-31), through the end of that day, or a date and time. */
  | { readonly kind: 'set'; readonly value: string }

/** A change the notes page asks the Session Host to make. */
export type MemoryNotesCommand =
  | {
      readonly operation: 'edit'
      readonly scope: MemoryNotesScope
      readonly noteId: string
      readonly text: string
      /** The details as they should be; empty removes them. */
      readonly details: string
      readonly until: MemoryNoteUntilEdit
    }
  /** Pin (always loaded) or unpin (on demand); pinning respects the always-loaded limit. */
  | {
      readonly operation: 'set-load'
      readonly scope: MemoryNotesScope
      readonly noteId: string
      readonly load: NoteLoadKind
    }
  | {
      readonly operation: 'delete'
      readonly scope: MemoryNotesScope
      readonly noteIds: readonly string[]
    }
  /** Undo of a delete: the notes as the delete returned them. */
  | {
      readonly operation: 'restore'
      readonly scope: MemoryNotesScope
      readonly notes: readonly NoteRecord[]
    }
  | { readonly operation: 'delete-expired'; readonly scope: MemoryNotesScope }
  /** A Project note to Personal notes, on demand there, so it never fills the always-loaded set. */
  | {
      readonly operation: 'move-to-personal'
      readonly projectPath: string
      readonly noteId: string
    }

export type MemoryNotesCommandResult =
  | { readonly kind: 'done' }
  /** The deleted notes, for the page's Undo. */
  | { readonly kind: 'deleted'; readonly notes: readonly NoteRecord[] }
  /**
   * Nothing changed, and why, in a sentence for the person; a restore that stopped partway names
   * the notes it brought back, and the page keeps its Undo to finish it.
   */
  | { readonly kind: 'refused'; readonly message: string }

/**
 * Counts of the last 30 days, from the Session Host's own record on this computer (#622 decision
 * 18). The record holds only the kind, the time and the note ID of each change, never note text.
 */
export interface MemoryActivityCounts {
  readonly days: number
  /** Notes the agent saved, corrections included. */
  readonly saved: number
  /** Saves undone in the conversation. */
  readonly undone: number
  /** Notes deleted from Settings > Memory. */
  readonly deleted: number
  /** Notes edited in Settings > Memory. */
  readonly edited: number
}

/**
 * How many notes a Memory provider holds that a copy on switch would take (#622 decision 5), for
 * "Copy your N notes into …?": every note of every set, expired ones included, and never a page
 * the user wrote in their vault. `unavailable` when its Personal notes cannot be read.
 */
export type MemoryProviderNotesCount =
  | { readonly kind: 'counted'; readonly notes: number }
  | { readonly kind: 'unavailable'; readonly reason: string }

/** Copy the notes of one Memory provider into another, before Settings switches to it. */
export interface MemoryNotesCopyRequest {
  readonly from: MemoryProviderChoice
  readonly to: MemoryProviderChoice
}

/** A note the copy names in its report. */
export interface MemoryCopiedNote {
  readonly noteId: string
  readonly text: string
}

/** A note the copy could not save, and why. */
export interface MemoryNoteCopyFailure extends MemoryCopiedNote {
  readonly reason: string
}

/**
 * What a copy on switch did (#622 decisions 5 and 24). The originals are never changed. A note
 * whose ID the target already holds is skipped, so copying twice copies nothing twice. One note
 * that fails does not stop the rest.
 */
export interface MemoryNotesCopyReport {
  /** Notes saved into the target, `unpinned` included. */
  readonly copied: number
  /** Notes the target already held, by ID. */
  readonly skipped: number
  readonly failed: readonly MemoryNoteCopyFailure[]
  /**
   * Pinned notes copied as on demand: pinned, they would have taken the target's always-loaded
   * notes past the limit (#622 decision 16).
   */
  readonly unpinned: readonly MemoryCopiedNote[]
  /** Sets of notes the source could not read, so none of their notes were copied. */
  readonly unread: readonly { readonly scope: MemoryNotesScope; readonly reason: string }[]
}

/**
 * Which folder Settings > Memory asks the folder dialog for: Comb's folder for a set of notes, the
 * user's Obsidian vault, or a folder inside the vault (a left-out folder), which the dialog opens
 * in and returns relative to the vault, as `Journal/Private`.
 */
export type MemoryFolderPurpose =
  | { readonly kind: 'comb' }
  | { readonly kind: 'vault' }
  | { readonly kind: 'in-vault'; readonly vault: string }
