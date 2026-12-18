/**
 * Importing notes from other tools into Personal notes (#622 decision 8, slice 16; maintainer
 * decisions 2026-12-18 Q20 and Q21): the memory files the Session Host found, the draft notes one
 * of them splits into for the review, and what an import did.
 */
import type { NoteSecretKind } from './memory'

/** The tools whose memory files Settings > Memory finds on its own. */
export type MemoryImportTool = 'hermes' | 'openclaw'

/** A memory file of another tool on the Session Host's computer. Its files are never changed. */
export interface MemoryImportSource {
  readonly tool: MemoryImportTool
  readonly file: 'MEMORY.md' | 'USER.md'
  /** A Hermes profile other than the default one, such as `work`. */
  readonly profile?: string
  readonly path: string
  /** How many entries the file splits into. */
  readonly entries: number
}

/** A Markdown file the person chose in the window's file dialog, with its text. */
export interface MemoryImportFile {
  readonly name: string
  readonly text: string
}

/** Which file to split into draft notes: one the Host found, by its path, or one the person chose. */
export type MemoryImportPreviewRequest =
  | { readonly kind: 'found'; readonly path: string }
  | ({ readonly kind: 'chosen' } & MemoryImportFile)

/** One entry of the file as a note the person can tick, untick and edit before importing. */
export interface MemoryImportDraft {
  readonly text: string
  readonly details?: string
  /** The text is shorter than the entry; the details hold the whole entry. */
  readonly shortened?: true
  /** Kinds of secret removed before the draft was shown; never the values. */
  readonly removedSecrets?: readonly NoteSecretKind[]
  /** Personal notes already hold a note with this text, so it starts unticked. */
  readonly alreadyThere?: true
  /** Why this entry cannot become a note, such as one that was only a secret. */
  readonly refused?: string
}

export type MemoryImportPreview =
  | {
      readonly kind: 'drafts'
      /** The file, as the review names it: "Hermes MEMORY.md" or "notes.md". */
      readonly origin: string
      readonly drafts: readonly MemoryImportDraft[]
    }
  | { readonly kind: 'unavailable'; readonly reason: string }

/** The notes the person ticked, as they edited them. */
export interface MemoryNotesImportRequest {
  /** The preview's `origin`, which each note keeps as where it came from. */
  readonly origin: string
  readonly notes: readonly { readonly text: string; readonly details?: string }[]
}

/**
 * What an import did. Each note is saved on its own, so one failure does not stop the rest; a note
 * whose text Personal notes already hold, or one imported just before it, is skipped.
 */
export interface MemoryNotesImportReport {
  readonly imported: number
  readonly skipped: readonly string[]
  readonly failed: readonly { readonly text: string; readonly reason: string }[]
}
