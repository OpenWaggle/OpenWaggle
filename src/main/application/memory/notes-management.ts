/**
 * The changes the Memory page makes to notes (#622 decisions 16, 18, 20 and 23): edit, pin or
 * unpin, delete with undo, delete the expired, and move a Project note to Personal notes. Each
 * goes through the active Memory provider, so an open Session sees the change at its next message
 * as an update from Settings (decision 3). Pinning, and an edit that makes the always-loaded set
 * larger, respect the limit. Nothing here throws: a refused or failed change is a sentence for the
 * person, and nothing changed, except a restore that stopped partway, which names the notes it
 * brought back.
 */
import { match } from '@diegogbrisa/ts-match'
import type { NoteRecord } from '@shared/types/memory'
import type {
  MemoryNotesCommand,
  MemoryNotesCommandResult,
  MemoryNoteUntilEdit,
} from '@shared/types/memory-notes-page'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as Result from 'effect/Result'
import type { AlwaysLoadedSaveCheck } from '../../domain/memory/always-loaded-limit'
import {
  type Note,
  type NoteScope,
  normalizeNoteDetails,
  normalizeNoteText,
  PERSONAL_NOTES,
} from '../../domain/memory/note'
import { parseNoteUntil } from '../../domain/memory/note-arguments'
import { checkAlwaysLoadedChange } from '../../domain/memory/notes-page-groups'
import { alreadyRestored, restoredNote } from '../../domain/memory/restored-note'
import { createLogger } from '../../logger'
import { MemoryProvider, type MemoryProviderShape } from '../../ports/memory-provider'
import { SettingsService } from '../../services/settings-service'
import { forgetMemoryActivity, recordMemoryActivity } from './memory-activity'
import { noteRecord } from './note-corrections'

const logger = createLogger('memory')

const DONE: MemoryNotesCommandResult = { kind: 'done' }
const GONE =
  'This note is no longer there: it was changed or deleted somewhere else. The list now shows the notes as they are.'

const UNTIL_REFUSED = 'Choose a date that has not passed yet, such as 2026-12-31.'

/** A read-only note (ADR 0097): it can be read, searched and pinned, never changed here. */
const READ_ONLY =
  'This note is read-only: it can be pinned or unpinned, but only where it is kept can it be changed or deleted.'

function refused(message: string) {
  const result: MemoryNotesCommandResult = { kind: 'refused', message }
  return result
}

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

function overLimitMessage(check: Extract<AlwaysLoadedSaveCheck, { fits: false }>, pin: boolean) {
  const action = pin ? 'Pinning this note' : 'This change'
  const remedy = pin
    ? 'Unpin or shorten another note first, or raise the limit above.'
    : 'Shorten the note, or unpin it so the agent finds it by searching.'
  return `${action} would take always-loaded notes to about ${String(check.neededTokens)} tokens, over the limit of ${String(check.limitTokens)}. ${remedy}`
}

function untilOf(note: Note, until: MemoryNoteUntilEdit, now: number) {
  return match(until)
    .with({ kind: 'keep' }, () => ({ ok: true, value: note.expiresAt }) as const)
    .with({ kind: 'clear' }, () => ({ ok: true, value: undefined }) as const)
    .with({ kind: 'set' }, ({ value }) => {
      const parsed = parseNoteUntil(value, now)
      return parsed.ok ? parsed : ({ ok: false, reason: UNTIL_REFUSED } as const)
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
    if (!note) return refused(GONE)
    if (note.readOnly) return refused(READ_ONLY)
    const edited = editedNote(note, command, context.now)
    if (!edited.ok) return refused(edited.reason)
    if (edited.unchanged) return DONE
    // An edit that does not make the set larger passes, so a note can be shortened over the limit.
    const check = checkAlwaysLoadedChange({
      notes,
      note: edited.note,
      limitTokens: yield* limitTokens(),
      now: context.now,
      allowNoGrowth: true,
    })
    if (!check.fits) return refused(overLimitMessage(check, false))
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
    if (!note) return refused(GONE)
    if (note.load === command.load) return DONE
    const next: Note = { ...note, load: command.load }
    const check = checkAlwaysLoadedChange({
      notes,
      note: next,
      limitTokens: yield* limitTokens(),
      now: context.now,
      allowNoGrowth: false,
    })
    if (!check.fits) return refused(overLimitMessage(check, true))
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
    const { deleted } = yield* context.provider.delete({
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
    const result: MemoryNotesCommandResult = { kind: 'deleted', notes: records }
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
    if (named.some((note) => note.readOnly)) return refused(READ_ONLY)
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

/** A restore that failed: nothing changed, or which notes came back before it stopped. */
function restoreFailed(restored: readonly Note[], error: Error) {
  if (restored.length === 0) return refused(`Nothing changed: ${error.message}`)
  const texts = restored.map((note) => `“${note.text}”`).join(', ')
  return refused(
    `Only some notes came back: ${texts}. The others could not be restored: ${error.message} Undo again to restore them.`,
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
    const notes = command.notes.map(restoredNote)
    const valid = notes.filter((note): note is Note => note !== null)
    if (valid.length !== notes.length) return refused('These notes cannot be restored.')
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
    return failure === null ? DONE : restoreFailed(restored, failure)
  })
}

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
    if (!note) return refused(GONE)
    if (note.readOnly) return refused(READ_ONLY)
    yield* context.provider.save({
      scope: PERSONAL_NOTES,
      note: { ...note, load: 'on-demand' },
      movedFrom: project,
    })
    yield* context.provider.delete({ scope: project, ids: [note.id] })
    return DONE
  })
}

function run(context: ManageContext, command: MemoryNotesCommand) {
  return match(command)
    .with({ operation: 'edit' }, (edit) => editNote(context, edit))
    .with({ operation: 'set-load' }, (setLoad) => setNoteLoad(context, setLoad))
    .with({ operation: 'delete' }, (remove) => deleteNamedNotes(context, remove))
    .with({ operation: 'restore' }, (restore) => restoreNotes(context, restore))
    .with({ operation: 'delete-expired' }, ({ scope }) => deleteExpiredNotes(context, scope))
    .with({ operation: 'move-to-personal' }, (move) => moveToPersonal(context, move))
    .exhaustive()
}

/** Makes one change the notes page asked for; never fails. */
export function manageMemoryNotes(command: MemoryNotesCommand, now: number = Date.now()) {
  return Effect.gen(function* () {
    const provider = yield* Effect.serviceOption(MemoryProvider)
    if (Option.isNone(provider)) return refused('Memory is not available here.')
    return yield* run({ provider: provider.value, now }, command)
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        logger.warn('A change to notes from Settings failed', {
          operation: command.operation,
          error: error.message,
        })
        return refused(`Nothing changed: ${error.message}`)
      }),
    ),
  )
}
