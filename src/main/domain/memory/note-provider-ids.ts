/**
 * Which Memory provider holds a note, read from its ID (ADR 0097). Comb's notes keep their bare
 * `n_…` IDs. A note an extension provider holds is named `<providerKey>:<rawId>`, where the
 * provider key is `ext:<extensionId>/<providerId>` and the raw ID is whatever non-empty string the
 * provider chose (a vault path, a database key). Edits and deletes route by this prefix.
 */
import { COMB_MEMORY_PROVIDER_KEY } from '@shared/constants/memory'
import { isNoteId, NoteId } from './note'

/** The built-in provider's key. */
export const COMB_PROVIDER_KEY = COMB_MEMORY_PROVIDER_KEY

/**
 * An extension provider's qualified note ID: its key (an extension ID has no `/` or `:`, and a
 * provider ID has no `:`), a colon, then the provider's own ID.
 */
const QUALIFIED_NOTE_ID_PATTERN =
  /^(?<providerKey>ext:[a-z0-9][a-z0-9._-]*\/[^:\s]+):(?<rawId>[\s\S]+)$/u

export interface NoteProviderReference {
  readonly providerKey: string
  /** The ID the provider itself uses for the note. */
  readonly rawId: string
}

/**
 * Whether an extension's Memory provider holds the note: its text is not the user's own, so a Run
 * that reads it has read outside content (ADR 0088, ADR 0097). A note with no provider key is
 * Comb's.
 */
export function isExtensionProviderNote(note: { readonly providerKey?: string }) {
  return note.providerKey !== undefined && note.providerKey !== COMB_PROVIDER_KEY
}

/** The ID OpenWaggle shows for an extension provider's note. */
export function qualifiedNoteId(providerKey: string, rawId: string) {
  return NoteId(`${providerKey}:${rawId}`)
}

/**
 * The provider and its own ID for `id`: Comb for a bare note ID, an extension provider for a
 * qualified one, or null when `id` is neither.
 */
export function noteProviderOf(id: string) {
  if (isNoteId(id)) {
    const comb: NoteProviderReference = { providerKey: COMB_PROVIDER_KEY, rawId: id }
    return comb
  }
  const groups = QUALIFIED_NOTE_ID_PATTERN.exec(id)?.groups
  const providerKey = groups?.providerKey
  const rawId = groups?.rawId
  if (!providerKey || !rawId) return null
  const reference: NoteProviderReference = { providerKey, rawId }
  return reference
}

/** Whether `value` names a note: Comb's own, or one an extension provider holds. */
export function isNoteReference(value: string): value is NoteId {
  return noteProviderOf(value) !== null
}
