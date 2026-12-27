/**
 * The Memory page's notes page (#622 decisions 16, 18, 20, 21 and 23): what the Session Host
 * sends the page for one set of notes, the changes the page asks for, and the local counts of the
 * last 30 days.
 */
import type { ExtensionInstallScope } from './extension-install'
import type { AlwaysLoadedLimit, NoteLoadKind, NoteRecord, NoteSource } from './memory'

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
   * An always-loaded note the limit leaves out: Sessions take the pinned notes in order and load
   * each that still fits (decision 16), so this one waits until others are unpinned or shortened.
   */
  readonly overLimit?: true
  readonly source: MemoryNoteSource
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
      /**
       * Providers that are on but did not answer, so their notes are missing from the page
       * (ADR 0097, revision 40).
       */
      readonly skippedProviders?: readonly MemorySkippedProvider[]
    }
  | {
      /** The store cannot be read now, such as a chosen folder on a missing drive. */
      readonly kind: 'unavailable'
      readonly scope: MemoryNotesScope
      readonly folder: MemoryStoreFolderView | null
      readonly reason: string
    }

/** A Memory provider a read went on without: it failed, was too slow, or waits for consent. */
export interface MemorySkippedProvider {
  readonly providerKey: string
  readonly name: string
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

/**
 * The page asks to open a note's link (Q53). The Session Host reads the note and checks its link:
 * an `https:` link opens; a link with a scheme the note's extension declares in `openUrlSchemes`
 * opens once the person allowed that scheme for that extension.
 */
export interface MemoryNoteLinkRequest {
  readonly scope: MemoryNotesScope
  readonly noteId: string
  /**
   * The person answered Allow to the question a `needs-approval` answer asked: its one-time token,
   * which the Host minted for that note, extension and scheme.
   */
  readonly approvalToken?: string
}

/** What the Session Host decided about a note's link. Only the window opens it. */
export type MemoryNoteLinkDecision =
  /** `allowed`: the Host saved the person's Allow on the way. */
  | { readonly kind: 'open'; readonly url: string; readonly allowed?: true }
  /**
   * The extension declares the scheme, and the person has not allowed it for that extension. An
   * Allow sends `approvalToken` back; it is good once, for a short time, for this note only.
   */
  | {
      readonly kind: 'needs-approval'
      readonly extensionId: string
      readonly extensionName: string
      readonly scheme: string
      readonly approvalToken: string
    }
  | { readonly kind: 'refused'; readonly message: string }

/** Take back the person's Allow of one scheme for one package, by ID and scope (Settings > Extensions). */
export interface MemoryNoteLinkRevokeRequest {
  readonly extensionId: string
  readonly scope: ExtensionInstallScope
  readonly scheme: string
}

/** `unchanged`: the extension had no Allow of that scheme to take back. */
export interface MemoryNoteLinkRevokeResult {
  readonly kind: 'revoked' | 'unchanged'
}

/** What opening a note's link did, as the page shows it. */
export type MemoryNoteLinkResult =
  | { readonly kind: 'opened'; readonly allowed?: true }
  | Exclude<MemoryNoteLinkDecision, { readonly kind: 'open' }>

export type MemoryNotesCommandResult =
  | { readonly kind: 'done' }
  /** The deleted notes, for the page's Undo, and why others stayed when some did. */
  | {
      readonly kind: 'deleted'
      readonly notes: readonly NoteRecord[]
      readonly message?: string
    }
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
  /** Notes deleted from the Memory page. */
  readonly deleted: number
  /** Notes edited on the Memory page. */
  readonly edited: number
}

/**
 * How many notes one Memory provider holds that a copy would take (#622 decision 5, ADR 0097), for
 * "Copy your N notes into …?": its Personal notes, expired ones included, never a read-only one.
 * `unavailable` when its Personal notes cannot be read.
 */
export type MemoryProviderNotesCount =
  | { readonly kind: 'counted'; readonly notes: number }
  | { readonly kind: 'unavailable'; readonly reason: string }

/**
 * Copy the Personal notes of one Memory provider into another, each named by its provider key:
 * `comb` or `ext:<extensionId>/<providerId>` (ADR 0097).
 */
export interface MemoryNotesCopyRequest {
  readonly from: string
  readonly to: string
}

/** A note the copy names in its report, by its ID in the provider it was copied from. */
export interface MemoryCopiedNote {
  readonly noteId: string
  readonly text: string
}

/** A note the copy could not save, and why. */
export interface MemoryNoteCopyFailure extends MemoryCopiedNote {
  readonly reason: string
}

/**
 * What a copy between providers did (#622 decisions 5 and 24, ADR 0097). The originals are never
 * changed. A note the target already holds (the same ID, or the same text and details) is skipped,
 * so copying twice copies nothing twice. One note that fails does not stop the rest.
 */
export interface MemoryNotesCopyReport {
  /** Notes saved into the target, `unpinned` included. */
  readonly copied: number
  /** Notes the target already held. */
  readonly skipped: number
  readonly failed: readonly MemoryNoteCopyFailure[]
  /**
   * Pinned notes copied as on demand: pinned, they would have taken the target's always-loaded
   * notes past the limit (#622 decision 16).
   */
  readonly unpinned: readonly MemoryCopiedNote[]
  /**
   * Notes whose text or details OpenWaggle had cut to its limits when it read them from the
   * source, so the copy holds less than the original does.
   */
  readonly shortened: readonly MemoryCopiedNote[]
  /** Sets of notes the source could not read, so none of their notes were copied. */
  readonly unread: readonly { readonly scope: MemoryNotesScope; readonly reason: string }[]
}
