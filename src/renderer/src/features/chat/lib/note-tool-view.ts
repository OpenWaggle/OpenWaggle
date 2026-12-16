import { SAVE_NOTE_TOOL_NAME, SEARCH_NOTES_TOOL_NAME } from '@shared/constants/memory'
import { Schema } from '@shared/schema'
import { saveNoteToolDetailsSchema, searchedNotesToolDetailsSchema } from '@shared/schemas/memory'
import type { JsonObject } from '@shared/types/json'
import type {
  NoteChange,
  SaveNoteToolDetails,
  SearchedNotesToolDetails,
} from '@shared/types/memory'
import { Option } from 'effect'
import { getResultError, getToolResultDetails, type ToolCallResultPayload } from './tool-call-block'
import { stringArg } from './tool-label-parts'

/** A save or removal the user declined when it waited for their approval (#622 decision 15). */
export type DeclinedNoteChange = Extract<SaveNoteToolDetails, { readonly kind: 'declined' }>

/**
 * What a note tool's row shows (#622 decision 20), from the details its result recorded: the save
 * marker comes from the real write, never from the agent's words. A call still running, refused
 * or failed has no such details, and shows like every other tool row.
 */
export type NoteToolView =
  | { readonly kind: 'change'; readonly change: NoteChange }
  | { readonly kind: 'declined'; readonly declined: DeclinedNoteChange }
  | { readonly kind: 'search'; readonly search: SearchedNotesToolDetails }

const decodeChange = Schema.decodeUnknownOption(saveNoteToolDetailsSchema)
const decodeSearch = Schema.decodeUnknownOption(searchedNotesToolDetailsSchema)

export function isNoteToolName(name: string) {
  return name === SAVE_NOTE_TOOL_NAME || name === SEARCH_NOTES_TOOL_NAME
}

export function noteToolView(name: string, result: ToolCallResultPayload | undefined) {
  if (!result || result.state === 'partial' || getResultError(result) !== null) return null
  const details = getToolResultDetails(result.content)
  let view: NoteToolView | null = null
  if (name === SAVE_NOTE_TOOL_NAME) view = changeView(details)
  if (name === SEARCH_NOTES_TOOL_NAME) {
    const search = Option.getOrUndefined(decodeSearch(details))
    if (search) view = { kind: 'search', search }
  }
  return view
}

function changeView(details: unknown) {
  const change = Option.getOrUndefined(decodeChange(details))
  if (!change) return null
  const view: NoteToolView =
    change.kind === 'declined' ? { kind: 'declined', declined: change } : { kind: 'change', change }
  return view
}

/**
 * A `save_note` call, whose row stays in sight when its turn folds: a change to the notes is
 * something the person may want to undo, not work to tuck away (#622).
 */
export function isNoteChangeCall(part: { readonly type: string; readonly name?: string }) {
  return part.type === 'tool-call' && part.name === SAVE_NOTE_TOOL_NAME
}

/** What the user calls the notes a change touched. */
export function noteScopeLabel(scope: SaveNoteToolDetails['scope']) {
  return scope === 'personal' ? 'Personal notes' : 'Project notes'
}

/** The row's lead words, by what the change did. */
export function noteChangeHeading(change: NoteChange) {
  const notes = noteScopeLabel(change.scope)
  if (change.kind === 'removed') return `Removed from ${notes}`
  return change.replaced && change.replaced.length > 0 ? `Updated in ${notes}` : `Saved to ${notes}`
}

/** The text after the lead words: the note, `old → new` for a correction, the removed notes. */
export function noteChangeSummary(change: NoteChange) {
  if (change.kind === 'removed') {
    return { before: null, after: change.notes.map((note) => note.text).join(' · ') }
  }
  const replaced = change.replaced ?? []
  return {
    before: replaced.length > 0 ? replaced.map((note) => note.text).join(' · ') : null,
    after: change.text,
  }
}

function secretsRemovedTag(count: number) {
  return `${String(count)} ${count === 1 ? 'secret' : 'secrets'} removed`
}

function approvalTag(change: NoteChange) {
  if (change.kind === 'saved' && change.editedByUser) return 'edited by you'
  return change.confirmedByUser ? 'approved by you' : null
}

/**
 * The quiet facts after the note: that the user approved it, or edited it before approving, and
 * how many kinds of secret were removed before it was saved, never which values. The settled
 * approval card under the row keeps the question and why it was asked; this row is the note
 * itself with Undo, so it says in a word who decided.
 */
export function noteChangeTags(change: NoteChange) {
  const approval = approvalTag(change)
  const tags = approval === null ? [] : [approval]
  const secrets = change.kind === 'saved' ? (change.removedSecrets?.length ?? 0) : 0
  if (secrets > 0) tags.push(secretsRemovedTag(secrets))
  return tags
}

/** A declined row's lead words: nothing was saved, or nothing removed. */
export function declinedNoteHeading(declined: DeclinedNoteChange) {
  return declined.change === 'save' ? 'Not saved' : 'Not removed'
}

/** What a `save_note` call still running asks for: a note saved, or the notes it names removed. */
export function pendingNoteChange(args: JsonObject) {
  return stringArg(args, 'text') === null ? ('remove' as const) : ('save' as const)
}

/**
 * A `save_note` call still running, in plain words (#622): "Saving a note…", or "Saving a note ·
 * waiting for you" while its approval card waits on the user.
 */
export function pendingNoteLabel(args: JsonObject, waiting: boolean) {
  const replaces = args.replaces
  const correcting = Array.isArray(replaces) && replaces.length > 0
  const action =
    pendingNoteChange(args) === 'remove'
      ? 'Removing notes'
      : correcting
        ? 'Updating a note'
        : 'Saving a note'
  return waiting ? `${action} · waiting for you` : `${action}…`
}
