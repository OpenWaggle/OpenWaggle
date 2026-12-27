/**
 * How the Memory page groups one set of notes (#622 decisions 16 and 23): the always-loaded
 * notes in effect with what they take of the limit, the on-demand notes in effect, and the expired
 * notes. A Session opens with each pinned note that still fits the limit, in order, so the page
 * marks the ones it leaves out.
 */
import {
  type AlwaysLoadedSaveCheck,
  alwaysLoadedTokens,
  checkAlwaysLoadedSave,
  type OpeningNote,
  selectAlwaysLoaded,
} from './always-loaded-limit'
import { isNoteExpired, type Note } from './note'
import { notesInEffect } from './always-loaded-limit'

export interface NotesPageGroups {
  readonly alwaysLoaded: readonly Note[]
  readonly onDemand: readonly Note[]
  readonly expired: readonly Note[]
  /** What the always-loaded notes take together. */
  readonly alwaysLoadedTokens: number
  /** The always-loaded notes no Session loads now, because the limit leaves them out. */
  readonly overLimitIds: ReadonlySet<string>
}

export function groupNotesForPage(notes: readonly Note[], now: number, limitTokens: number) {
  const current = notesInEffect(notes, now)
  const alwaysLoaded = current.filter((note) => note.load === 'always')
  const selection = selectAlwaysLoaded(alwaysLoaded, limitTokens)
  const loaded = new Set<string>(selection.loaded.map((note) => note.id))
  const groups: NotesPageGroups = {
    alwaysLoaded,
    onDemand: current.filter((note) => note.load === 'on-demand'),
    expired: notes.filter((note) => isNoteExpired(note, now)),
    alwaysLoadedTokens: alwaysLoadedTokens(alwaysLoaded),
    overLimitIds: new Set(
      alwaysLoaded.filter((note) => !loaded.has(note.id)).map((note) => note.id),
    ),
  }
  return groups
}

/** The tokens one note takes in the opening: its line with its ID, and a page's text. */
export function noteOpeningTokens(note: OpeningNote) {
  return alwaysLoadedTokens([note])
}

/**
 * Whether a change the person makes in Settings keeps the always-loaded set of its scope within
 * the limit: `note` as it will be, against the set as it is. A note that will not load always, or
 * will have expired, takes nothing. With `allowNoGrowth`, an edit that does not make an
 * over-limit set larger passes, so shortening a note after the limit was lowered still works.
 */
export function checkAlwaysLoadedChange(input: {
  readonly notes: readonly Note[]
  readonly note: Note
  readonly limitTokens: number
  readonly now: number
  readonly allowNoGrowth: boolean
}) {
  const fits: AlwaysLoadedSaveCheck = { fits: true }
  if (input.note.load !== 'always' || isNoteExpired(input.note, input.now)) return fits
  const alwaysLoaded = notesInEffect(input.notes, input.now).filter(
    (note) => note.load === 'always',
  )
  const check = checkAlwaysLoadedSave({
    alwaysLoaded,
    note: input.note,
    limitTokens: input.limitTokens,
  })
  if (!check.fits && input.allowNoGrowth && check.neededTokens <= check.currentTokens) return fits
  return check
}
