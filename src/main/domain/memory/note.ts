/**
 * A Note in Memory (#622): one short, lasting fact the agent carries from one Session to the next.
 * This model is OpenWaggle's own; a Memory provider only stores it (decision 13).
 */
import type { NoteLoadKind } from '@shared/types/memory'
import { Brand } from 'effect'

/** Globally unique, so notes from two Environments can be merged later without clashes. */
export type NoteId = string & Brand.Brand<'NoteId'>
export const NoteId = Brand.nominal<NoteId>()

/**
 * Which set of notes: Personal notes are about the user; Project notes are about one project and
 * are stored apart from them (decision 10).
 */
export type NoteScope =
  | { readonly kind: 'personal' }
  | { readonly kind: 'project'; readonly projectPath: string }

export const PERSONAL_NOTES: NoteScope = { kind: 'personal' }

/** Who wrote the note's current text: the agent, or the person from Settings. */
export type NoteAuthor = 'agent' | 'user'

export interface Note {
  readonly id: NoteId
  /** The Environment identity of the Session Host that created the note (decision 21). */
  readonly environmentId: string
  /** One line. */
  readonly text: string
  readonly details?: string
  readonly load: NoteLoadKind
  /**
   * The instant the note stops applying (decision 23), such as the end of a trip. An expired note
   * is kept until someone deletes it, but no Session loads it and no search finds it.
   */
  readonly expiresAt?: number
  /** The Session the note was saved from; absent for a note the person wrote in Settings. */
  readonly sourceSessionId?: string
  /**
   * The file another tool kept the note in, for a note the person imported from it (#622 slice
   * 16, maintainer decision Q22), such as "Hermes USER.md"; absent for every other note. The
   * notes page shows it; the agent never sees it. Edits, pins and copies keep it.
   */
  readonly importedFrom?: string
  readonly createdAt: number
  readonly updatedAt: number
  readonly generatedBy: NoteAuthor
  /**
   * When the user confirmed the note, as when they approved its save after outside content
   * (decision 15). OKF's `verified` field; the notes page shows it as "Confirmed by you".
   */
  readonly confirmedByUserAt?: number
  /**
   * A page the user wrote, such as one in their Obsidian vault (#622 decision 24): the agent reads
   * it, in full when it is always loaded, and can neither change nor remove it. Its ID is a page
   * ID, and `details` holds the page.
   */
  readonly readOnly?: true
  /**
   * The folder a read-only page is in within its provider, such as `Journal` for
   * `Journal/Monday.md`, so the person can tell pages with the same name apart; absent at the top.
   */
  readonly pageFolder?: string
}

/** A one-line note that fits an always-loaded list; longer facts belong in `details`. */
export const NOTE_TEXT_MAX_LENGTH = 300
export const NOTE_DETAILS_MAX_LENGTH = 4000

const NOTE_ID_PREFIX = 'n_'
const PAGE_NOTE_ID_PREFIX = 'p_'
/** Crockford's base32 in lower case: no i, l, o or u, so an ID reads back unambiguously. */
const BASE32 = '0123456789abcdefghjkmnpqrstvwxyz'
const BASE32_BITS = 5
const BITS_PER_BYTE = 8
const BASE32_RADIX = 32
const TIME_CHARACTERS = 10
const RANDOM_CHARACTERS = 16
const RANDOM_BYTES = (RANDOM_CHARACTERS * BASE32_BITS) / BITS_PER_BYTE
const NOTE_ID_PATTERN = new RegExp(
  `^${NOTE_ID_PREFIX}[${BASE32}]{${TIME_CHARACTERS + RANDOM_CHARACTERS}}$`,
)
const PAGE_NOTE_ID_CHARACTERS = TIME_CHARACTERS + RANDOM_CHARACTERS
const PAGE_NOTE_ID_BYTES = Math.ceil((PAGE_NOTE_ID_CHARACTERS * BASE32_BITS) / BITS_PER_BYTE)
const PAGE_NOTE_ID_PATTERN = new RegExp(
  `^${PAGE_NOTE_ID_PREFIX}[${BASE32}]{${PAGE_NOTE_ID_CHARACTERS}}$`,
)

function encodeTime(timeMs: number) {
  let remaining = Math.max(0, Math.floor(timeMs))
  let encoded = ''
  for (let index = 0; index < TIME_CHARACTERS; index += 1) {
    encoded = `${BASE32[remaining % BASE32_RADIX] ?? '0'}${encoded}`
    remaining = Math.floor(remaining / BASE32_RADIX)
  }
  return encoded
}

function encodeRandom(random: Uint8Array, characters = RANDOM_CHARACTERS) {
  let buffer = 0
  let bits = 0
  let encoded = ''
  for (const byte of random.subarray(0, Math.ceil((characters * BASE32_BITS) / BITS_PER_BYTE))) {
    buffer = (buffer << BITS_PER_BYTE) | byte
    bits += BITS_PER_BYTE
    while (bits >= BASE32_BITS) {
      bits -= BASE32_BITS
      encoded += BASE32[(buffer >> bits) % BASE32_RADIX] ?? '0'
    }
    buffer %= 1 << bits
  }
  return encoded.slice(0, characters).padEnd(characters, '0')
}

/**
 * A Note ID: the time it was made, then 80 random bits, so IDs sort by age and two Environments
 * never make the same one. `random` needs at least 10 bytes.
 */
export function formatNoteId(timeMs: number, random: Uint8Array) {
  return NoteId(`${NOTE_ID_PREFIX}${encodeTime(timeMs)}${encodeRandom(random)}`)
}

export const NOTE_ID_RANDOM_BYTES = RANDOM_BYTES

export function isNoteId(value: string): value is NoteId {
  return NOTE_ID_PATTERN.test(value)
}

/**
 * The ID of a page a provider holds that OpenWaggle did not save, such as a page the user wrote in
 * their vault (#622 decision 24): `digest`, a hash of where the page is, in base32. The same page
 * keeps its ID while it stays where it is. `digest` needs at least 17 bytes.
 */
export function formatPageNoteId(digest: Uint8Array) {
  return NoteId(`${PAGE_NOTE_ID_PREFIX}${encodeRandom(digest, PAGE_NOTE_ID_CHARACTERS)}`)
}

export const PAGE_NOTE_ID_DIGEST_BYTES = PAGE_NOTE_ID_BYTES

export function isPageNoteId(value: string): value is NoteId {
  return PAGE_NOTE_ID_PATTERN.test(value)
}

/** An ID a tool call may name: a note OpenWaggle saved, or a page a provider holds. */
export function isNoteReference(value: string): value is NoteId {
  return isNoteId(value) || isPageNoteId(value)
}

/** Whether the note's expiry has passed at `now`. */
export function isNoteExpired(note: Pick<Note, 'expiresAt'>, now: number) {
  return note.expiresAt !== undefined && now >= note.expiresAt
}

type NormalizedText =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: string }

/** `raw` as one line: every run of whitespace, line breaks included, becomes one space. */
export function noteTextAsOneLine(raw: string) {
  return raw.replace(/\s+/g, ' ').trim()
}

/** A note's text as one line, or why it cannot be saved. */
export function normalizeNoteText(raw: string) {
  const text = noteTextAsOneLine(raw)
  let result: NormalizedText = { ok: true, text }
  if (!text) result = { ok: false, reason: 'The note text is empty.' }
  if (text.length > NOTE_TEXT_MAX_LENGTH) {
    result = {
      ok: false,
      reason: `The note text is ${text.length} characters; keep it to one line of at most ${NOTE_TEXT_MAX_LENGTH} and put the rest in details.`,
    }
  }
  return result
}

/** Optional details: trimmed, absent when blank, or why they cannot be saved. */
export function normalizeNoteDetails(raw: string | undefined) {
  const details = raw?.trim() ?? ''
  let result: NormalizedText | { readonly ok: true; readonly text: undefined } = {
    ok: true,
    text: details || undefined,
  }
  if (details.length > NOTE_DETAILS_MAX_LENGTH) {
    result = {
      ok: false,
      reason: `The note details are ${details.length} characters; keep them to at most ${NOTE_DETAILS_MAX_LENGTH}.`,
    }
  }
  return result
}
