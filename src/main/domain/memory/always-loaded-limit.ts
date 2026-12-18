/**
 * The always-loaded limit (#622 decision 16): how many tokens each set of always-loaded notes may
 * take in the opening of a Session. Tokens are OpenWaggle's own estimate of 3 characters per token,
 * the same for every model, so the same notes fit whichever model a Session uses. A note counts
 * as its line in the opening, ID and formatting included, plus the line break after it; a page the
 * user wrote counts whole, as the opening loads it.
 */
import { memoryOpeningLine, type OpeningNote } from './memory-opening'
import type { NoteId } from './note'

const CHARACTERS_PER_TOKEN = 3
const LINE_BREAK_CHARACTERS = 1

function openingCharacters(notes: readonly OpeningNote[]) {
  return notes.reduce(
    (total, note) => total + memoryOpeningLine(note).length + LINE_BREAK_CHARACTERS,
    0,
  )
}

/** The estimated tokens these notes take in the opening. */
export function alwaysLoadedTokens(notes: readonly OpeningNote[]) {
  return Math.ceil(openingCharacters(notes) / CHARACTERS_PER_TOKEN)
}

/**
 * The always-loaded notes a Session opens with: in order, up to the limit. After the limit was
 * lowered below what is pinned, the rest are left out and counted, and nothing is deleted.
 */
export function selectAlwaysLoaded<T extends OpeningNote>(
  notes: readonly T[],
  limitTokens: number,
) {
  let characters = 0
  let loaded = 0
  for (const note of notes) {
    const next = characters + openingCharacters([note])
    if (Math.ceil(next / CHARACTERS_PER_TOKEN) > limitTokens) break
    characters = next
    loaded += 1
  }
  return { loaded: notes.slice(0, loaded), overLimit: notes.length - loaded }
}

export type AlwaysLoadedSaveCheck =
  | { readonly fits: true }
  | {
      readonly fits: false
      /** What the set takes now. */
      readonly currentTokens: number
      /** What it would take with the note. */
      readonly neededTokens: number
      readonly limitTokens: number
    }

/**
 * Whether saving `note` as always loaded keeps its set within the limit. The notes it replaces
 * leave the set (#622 decision 22), and a note saved again under its own ID counts once.
 */
export function checkAlwaysLoadedSave(input: {
  readonly alwaysLoaded: readonly OpeningNote[]
  readonly note: OpeningNote
  readonly replaces?: readonly NoteId[]
  readonly limitTokens: number
}) {
  const leaving = new Set<string>([input.note.id, ...(input.replaces ?? [])])
  const kept = input.alwaysLoaded.filter((note) => !leaving.has(note.id))
  const neededTokens = alwaysLoadedTokens([...kept, input.note])
  const check: AlwaysLoadedSaveCheck =
    neededTokens <= input.limitTokens
      ? { fits: true }
      : {
          fits: false,
          currentTokens: alwaysLoadedTokens(input.alwaysLoaded),
          neededTokens,
          limitTokens: input.limitTokens,
        }
  return check
}
