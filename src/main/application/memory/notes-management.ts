/**
 * The changes the Memory page makes to notes (#622 decisions 16, 18, 20 and 23): edit, pin or
 * unpin, delete with undo, delete the expired, and move a Project note to Personal notes. Each
 * goes through the active Memory provider, so an open Session sees the change at its next message
 * as an update from Settings (decision 3). Pinning, and an edit that makes the always-loaded set
 * larger, respect the limit. Nothing here throws: a refused or failed change is a sentence for the
 * person, and nothing changed, except a restore that stopped partway, which names the notes it
 * brought back.
 */
import { matchBy } from '@openwaggle/ts-match'
import type { NoteRecord } from '@shared/types/memory'
import type {
  MemoryNotesCommand,
  MemoryNotesCommandResult,
  MemoryNoteUntilEdit,
} from '@shared/types/memory-notes-page'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as Result from 'effect/Result'
import {
  type Note,
  type NoteScope,
  normalizeNoteDetails,
  normalizeNoteText,
  PERSONAL_NOTES,
} from '../../domain/memory/note'
import { parseNoteUntil } from '../../domain/memory/note-arguments'
import { checkAlwaysLoadedChange } from '../../domain/memory/notes-page-groups'
import { alreadyRestored, restoredNote } from '../../domain/memory/note-arguments'
import { createLogger } from '../../logger'
import { MemoryProvider, type MemoryProviderShape } from '../../ports/memory-provider'
import { SettingsService } from '../../services/settings-service'
import { forgetMemoryActivity, recordMemoryActivity } from './memory-activity'
import { noteRecord } from './note-corrections'
import {
  NOTE_GONE_MESSAGE,
  NOTE_READ_ONLY_MESSAGE,
  NOTE_UNTIL_REFUSED_MESSAGE,
  overLimitMessage,
  providerNameOf,
  refusedResult,
  restoreFailedResult,
  shortenedEditMessage,
  shortenedRestoreMessage,
} from './notes-management-messages'

const logger = createLogger('memory')

const DONE: MemoryNotesCommandResult = { kind: 'done' }

interface ManageContext {
  readonly provider: MemoryProviderShape
  readonly now: number
}

/** Every note of the scope, expired ones included. */
function allNotes(context: ManageContext, scope: NoteScope) {
  return context.provider.list({ scope, expiry: 'all' }).pipe(Effect.map(({ notes }) => notes))
}

function findNote(context: ManageContext, scope: NoteScope, noteId: string) {
  return allNotes(context, scope).pipe(
    Effect.map((notes) => ({ notes, note: notes.find((note) => note.id === noteId) })),
  )
}

function limitTokens() {
  return Effect.gen(function* () {
    const settings = yield* (yield* SettingsService).get()
    return settings.memoryAlwaysLoadedLimit
  })
}

function untilOf(note: Note, until: MemoryNoteUntilEdit, now: number) {
  return matchBy(until, 'kind')
    .with('keep', () => ({ ok: true, value: note.expiresAt }) as const)
    .with('clear', () => ({ ok: true, value: undefined }) as const)
    .with('set', ({ value }) => {
      const parsed = parseNoteUntil(value, now)
      return parsed.ok ? parsed : ({ ok: false, reason: NOTE_UNTIL_REFUSED_MESSAGE } as const)
    })
    .exhaustive()
}

/** The note as the person edited it, or why it cannot be saved. */
function editedNote(
  note: Note,
  command: Extract<MemoryNotesCommand, { operation: 'edit' }>,
  now: number,
) {
  const text = normalizeNoteText(command.text)
  if (!text.ok) return { ok: false, reason: text.reason } as const
  const details = normalizeNoteDetails(command.details)
  if (!details.ok) return { ok: false, reason: details.reason } as const
  const until = untilOf(note, command.until, now)
  if (!until.ok) return { ok: false, reason: until.reason } as const
  const unchanged =
    text.text === note.text && details.text === note.details && until.value === note.expiresAt
  // Spread, so fields this code does not know, such as the person's confirmation, stay.
  const { details: _oldDetails, expiresAt: _oldExpiry, ...kept } = note
  const next: Note = {
    ...kept,
    text: text.text,
    ...(details.text === undefined ? {} : { details: details.text }),
    ...(until.value === undefined ? {} : { expiresAt: until.value }),
    updatedAt: now,
    generatedBy: 'user',
  }
  return { ok: true, unchanged, note: next } as const
}

function editNote(
  context: ManageContext,
  command: Extract<MemoryNotesCommand, { operation: 'edit' }>,
) {
  return Effect.gen(function* () {
    const { notes, note } = yield* findNote(context, command.scope, command.noteId)
    if (!note) return refusedResult(NOTE_GONE_MESSAGE)
    if (note.readOnly) return refusedResult(NOTE_READ_ONLY_MESSAGE)
    if (note.shortened) {
      return refusedResult(shortenedEditMessage(yield* providerNameOf(note.providerKey)))
    }
    const edited = editedNote(note, command, context.now)
    if (!edited.ok) return refusedResult(edited.reason)
    if (edited.unchanged) return DONE
    // An edit that does not make the set larger passes, so a note can be shortened over the limit.
    const check = checkAlwaysLoadedChange({
      notes,
      note: edited.note,
      limitTokens: yield* limitTokens(),
      now: context.now,
      allowNoGrowth: true,
    })
    if (!check.fits) return refusedResult(overLimitMessage(check, false))
    yield* context.provider.save({ scope: command.scope, note: edited.note })
    yield* recordMemoryActivity('edited', [note.id], context.now)
    return DONE
  })
}

function setNoteLoad(
  context: ManageContext,
  command: Extract<MemoryNotesCommand, { operation: 'set-load' }>,
) {
  return Effect.gen(function* () {
    const { notes, note } = yield* findNote(context, command.scope, command.noteId)
    if (!note) return refusedResult(NOTE_GONE_MESSAGE)
    if (note.load === command.load) return DONE
    const next: Note = { ...note, load: command.load }
    const check = checkAlwaysLoadedChange({
      notes,
      note: next,
      limitTokens: yield* limitTokens(),
      now: context.now,
      allowNoGrowth: false,
    })
    if (!check.fits) return refusedResult(overLimitMessage(check, true))
    const { setLoad } = context.provider
    yield* setLoad === undefined
      ? context.provider.save({ scope: command.scope, note: next })
      : setLoad({ scope: command.scope, id: note.id, load: command.load })
    return DONE
  })
}

/** Deletes the named notes the scope holds; the result carries them, for Undo. */
function deleteNotes(context: ManageContext, scope: NoteScope, notes: readonly Note[]) {
  return Effect.gen(function* () {
    if (notes.length === 0) return { kind: 'deleted', notes: [] } satisfies MemoryNotesCommandResult
    const { deleted, failure } = yield* context.provider.delete({
      scope,
      ids: notes.map((note) => note.id),
    })
    const gone = new Set<string>(deleted)
    const records: NoteRecord[] = notes.filter((note) => gone.has(note.id)).map(noteRecord)
    yield* recordMemoryActivity(
      'deleted',
      records.map((note) => note.id),
      context.now,
    )
    const result: MemoryNotesCommandResult = {
      kind: 'deleted',
      notes: records,
      ...(failure === undefined ? {} : { message: `Some notes stayed: ${failure.message}` }),
    }
    return result
  })
}

function deleteNamedNotes(
  context: ManageContext,
  command: Extract<MemoryNotesCommand, { operation: 'delete' }>,
) {
  return Effect.gen(function* () {
    const wanted = new Set(command.noteIds)
    const named = (yield* allNotes(context, command.scope)).filter((note) => wanted.has(note.id))
    if (named.some((note) => note.readOnly)) return refusedResult(NOTE_READ_ONLY_MESSAGE)
    return yield* deleteNotes(context, command.scope, named)
  })
}

function deleteExpiredNotes(context: ManageContext, scope: NoteScope) {
  return context.provider.list({ scope, expiry: 'expired' }).pipe(
    Effect.flatMap(({ notes }) =>
      deleteNotes(
        context,
        scope,
        notes.filter((note) => !note.readOnly),
      ),
    ),
  )
}

/**
 * Undo of a delete: the notes as they were, whatever the limit says now, since the person only
 * takes back their own change. The deletes of the notes it writes leave the counts. A note the scope
 * already holds as it was, written by an Undo that stopped partway, is skipped, so Undo again
 * finishes the restore.
 */
function restoreNotes(
  context: ManageContext,
  command: Extract<MemoryNotesCommand, { operation: 'restore' }>,
) {
  return Effect.gen(function* () {
    const shortened = command.notes.filter((note) => note.shortened === true)
    const restorable = command.notes.filter((note) => note.shortened !== true)
    const [firstShortened] = shortened
    if (firstShortened !== undefined && restorable.length === 0) {
      return refusedResult(
        shortenedRestoreMessage(yield* providerNameOf(firstShortened.providerKey)),
      )
    }
    const notes = restorable.map(restoredNote)
    const valid = notes.filter((note): note is Note => note !== null)
    if (valid.length !== notes.length) return refusedResult('These notes cannot be restored.')
    const held = new Map((yield* allNotes(context, command.scope)).map((note) => [note.id, note]))
    const restored: Note[] = []
    let failure: Error | null = null
    for (const note of valid.filter((candidate) => !alreadyRestored(held, candidate))) {
      const saved = yield* Effect.result(context.provider.save({ scope: command.scope, note }))
      if (Result.isFailure(saved)) {
        failure = saved.failure
        break
      }
      restored.push(note)
    }
    yield* forgetMemoryActivity(
      'deleted',
      restored.map((note) => note.id),
    )
    if (failure !== null) return restoreFailedResult(restored, failure)
    if (firstShortened !== undefined) {
      return refusedResult(
        shortenedRestoreMessage(yield* providerNameOf(firstShortened.providerKey)),
      )
    }
    return DONE
  })
}

const STILL_IN_PROJECT = 'The note is in your Personal notes now, but it is still in the project:'

/**
 * A Project note to Personal notes (decision 10), loaded on demand there so it never fails the
 * always-loaded limit. It is saved there before it leaves the project, so a failure between the
 * two leaves it in both, never in neither.
 */
function moveToPersonal(
  context: ManageContext,
  command: Extract<MemoryNotesCommand, { operation: 'move-to-personal' }>,
) {
  return Effect.gen(function* () {
    const project: NoteScope = { kind: 'project', projectPath: command.projectPath }
    const { note } = yield* findNote(context, project, command.noteId)
    if (!note) return refusedResult(NOTE_GONE_MESSAGE)
    if (note.readOnly) return refusedResult(NOTE_READ_ONLY_MESSAGE)
    if (note.shortened) {
      return refusedResult(shortenedEditMessage(yield* providerNameOf(note.providerKey)))
    }
    yield* context.provider.save({
      scope: PERSONAL_NOTES,
      note: { ...note, load: 'on-demand' },
      movedFrom: project,
    })
    // The copy is saved, so a failure here never reads as nothing changed.
    return yield* context.provider.delete({ scope: project, ids: [note.id] }).pipe(
      Effect.match({
        onSuccess: () => DONE,
        onFailure: ({ message }) => refusedResult(`${STILL_IN_PROJECT} ${message}`),
      }),
    )
  })
}

function run(context: ManageContext, command: MemoryNotesCommand) {
  return matchBy(command, 'operation')
    .with('edit', (edit) => editNote(context, edit))
    .with('set-load', (setLoad) => setNoteLoad(context, setLoad))
    .with('delete', (remove) => deleteNamedNotes(context, remove))
    .with('restore', (restore) => restoreNotes(context, restore))
    .with('delete-expired', ({ scope }) => deleteExpiredNotes(context, scope))
    .with('move-to-personal', (move) => moveToPersonal(context, move))
    .exhaustive()
}

/** Makes one change the notes page asked for; never fails. */
export function manageMemoryNotes(command: MemoryNotesCommand, now: number = Date.now()) {
  return Effect.gen(function* () {
    const provider = yield* Effect.serviceOption(MemoryProvider)
    if (Option.isNone(provider)) return refusedResult('Memory is not available here.')
    return yield* run({ provider: provider.value, now }, command)
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        logger.warn('A change to notes from Settings failed', {
          operation: command.operation,
          error: error.message,
        })
        return refusedResult(`Nothing changed: ${error.message}`)
      }),
    ),
  )
}
