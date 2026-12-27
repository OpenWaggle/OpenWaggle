/**
 * Corrections and removals by `save_note` (#622 decision 23). Before a save replaces or removes
 * notes, the tool reads them, so its result can carry their text and fields: the store keeps none
 * of the old text, and Undo restores the old notes from the Session's transcript.
 */
import type { NoteRecord, RemovedNotesToolDetails } from '@shared/types/memory'
import * as Effect from 'effect/Effect'
import type { Note, NoteId, NoteScope } from '../../domain/memory/note'
import type { OwnNoteWrite } from '../../domain/memory/note-changes'
import type { AgentKernelMemoryToolResult } from '../../ports/agent-kernel-memory'
import {
  type MemoryProviderError,
  MemoryProviderRefusal,
  memoryRefusalOf,
  type MemoryProviderShape,
} from '../../ports/memory-provider'

type FoundNotes =
  | { readonly ok: true; readonly notes: readonly Note[] }
  | { readonly ok: false; readonly reason: string }

/** What the user calls the scope's notes. */
export function noteScopeLabel(scope: NoteScope) {
  return scope.kind === 'personal' ? 'Personal notes' : 'Project notes'
}

export function noteRecord(note: Note) {
  const record: NoteRecord = note
  return record
}

/**
 * The notes `ids` names, expired ones included, or why the save cannot go on: an ID the scope
 * does not hold is refused rather than ignored, so a mistyped ID never turns a correction into a
 * second note, and a read-only note is refused (ADR 0097).
 */
export function findReplacedNotes(
  provider: MemoryProviderShape,
  scope: NoteScope,
  ids: readonly NoteId[],
) {
  return Effect.gen(function* () {
    if (ids.length === 0) {
      const none: FoundNotes = { ok: true, notes: [] }
      return none
    }
    const { notes } = yield* provider.list({ scope, expiry: 'all' })
    const byId = new Map(notes.map((note) => [note.id, note]))
    const missing = ids.filter((id) => !byId.has(id))
    const named = ids.flatMap((id) => byId.get(id) ?? [])
    const readOnly = named.filter((note) => note.readOnly === true)
    let found: FoundNotes = { ok: true, notes: named }
    if (readOnly.length > 0) found = { ok: false, reason: readOnlyRefusal(readOnly) }
    if (missing.length > 0) {
      found = {
        ok: false,
        reason: `${noteScopeLabel(scope)} hold no note ${missing.join(', ')}. Use the IDs listed at the start of the conversation or found by searching the notes.`,
      }
    }
    return found
  })
}

/**
 * Why a save cannot change read-only notes (ADR 0097), and what the agent does instead: keep its
 * own note and tell the user.
 */
export function readOnlyRefusal(notes: readonly Note[]) {
  const named = notes.map((note) => `${note.id} (${JSON.stringify(note.text)})`).join(', ')
  const verb = notes.length === 1 ? 'is a read-only note' : 'are read-only notes'
  const them = notes.length === 1 ? 'it' : 'them'
  return `${named} ${verb}, and you cannot change or remove ${them}. To keep what you learned, save your own note without "replaces", and tell the user what their note says.`
}

export interface RemoveNotesInput {
  readonly provider: MemoryProviderShape
  readonly scope: NoteScope
  readonly notes: readonly Note[]
  /** The user approved the removal when it waited for them (decision 15). */
  readonly confirmedByUser: boolean
  readonly onWritten?: (write: OwnNoteWrite) => Effect.Effect<void>
  /** The result quotes an extension's provider, so the Run has read outside content. */
  readonly onProviderNotesRead?: () => void
}

/** The named notes that stayed when only some could be removed, and why. */
function stayedNotice(stayed: readonly Note[], failure: MemoryProviderError) {
  const why = memoryRefusalOf(failure) ?? 'Memory is unavailable right now.'
  return `Not removed, tell the user: ${stayed.map((note) => note.id).join(', ')}. ${why}`
}

/**
 * Removes the notes a `save_note` without text named, and records them for Undo. `onWritten` hears
 * the removal before the agent reads the result, so it never comes back to this Session.
 */
export function removeNotes(input: RemoveNotesInput) {
  const { provider, scope, notes, onWritten } = input
  return Effect.gen(function* () {
    const { deleted, failure } = yield* provider.delete({
      scope,
      ids: notes.map((note) => note.id),
    })
    if (failure instanceof MemoryProviderRefusal) input.onProviderNotesRead?.()
    if (onWritten) yield* onWritten({ removed: deleted })
    const deletedIds = new Set<string>(deleted)
    const removed = notes.filter((note) => deletedIds.has(note.id))
    if (removed.length === 0) {
      const gone: AgentKernelMemoryToolResult = {
        text: `Those notes were already gone from ${noteScopeLabel(scope)}.`,
        details: null,
      }
      return gone
    }
    const details: RemovedNotesToolDetails = {
      kind: 'removed',
      scope: scope.kind,
      notes: removed.map(noteRecord),
      ...(input.confirmedByUser ? { confirmedByUser: true } : {}),
    }
    const lines = removed.map((note) => `- ${note.id}: ${note.text}`)
    if (failure !== undefined) {
      lines.push(
        stayedNotice(
          notes.filter((note) => !deletedIds.has(note.id)),
          failure,
        ),
      )
    }
    const approved = input.confirmedByUser ? 'The user approved this removal. ' : ''
    const result: AgentKernelMemoryToolResult = {
      text: `${approved}Removed from ${noteScopeLabel(scope)}:\n${lines.join('\n')}`,
      details,
    }
    return result
  })
}
