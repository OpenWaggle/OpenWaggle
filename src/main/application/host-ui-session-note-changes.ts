import { noteChangeReferenceSchema, revertNoteChangeInputSchema } from '@shared/schemas/memory'
import { SessionId } from '@shared/types/brand'
import type {
  NoteChangeReference,
  NoteChangeState,
  RevertNoteChangeResult,
} from '@shared/types/memory'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import { PERSONAL_NOTES, type NoteScope } from '../domain/memory/note'
import { MemoryProvider } from '../ports/memory-provider'
import { ReplacedNotesStore } from '../ports/replaced-notes-store'
import { SeenNotesStore } from '../ports/seen-notes-store'
import { SessionRepository } from '../ports/session-repository'
import { StoppedUndosStore } from '../ports/stopped-undos-store'
import { SettingsService } from '../services/settings-service'
import {
  decodeSessionOperationArgument,
  requireArgCount,
} from './host-ui-session-operation-validation'
import { readNoteChangeState, revertNoteChange } from './memory/note-change-revert'

/**
 * The notes a change's row names: Personal notes, or the project the Session works in. A Session
 * that is gone, or a project change in a Session without one, has none.
 */
function changeScope(reference: NoteChangeReference) {
  if (reference.change.scope === 'personal') return Effect.succeed<NoteScope | null>(PERSONAL_NOTES)
  return Effect.gen(function* () {
    const sessions = yield* Effect.serviceOption(SessionRepository)
    if (Option.isNone(sessions)) return null
    const [session] = yield* sessions.value.listByIds([SessionId(reference.sessionId)])
    const projectPath = session?.projectPath ?? null
    const scope: NoteScope | null = projectPath === null ? null : { kind: 'project', projectPath }
    return scope
  })
}

/**
 * The Host's Memory provider and the change's notes, with the notes corrections replaced and the
 * Undos that stopped partway, or null when the provider or the notes are missing.
 */
function changeTarget(reference: NoteChangeReference) {
  return Effect.gen(function* () {
    const provider = yield* Effect.serviceOption(MemoryProvider)
    if (Option.isNone(provider)) return null
    const scope = yield* changeScope(reference)
    if (scope === null) return null
    const replacedNotes = yield* Effect.serviceOption(ReplacedNotesStore)
    const stoppedUndos = yield* Effect.serviceOption(StoppedUndosStore)
    return {
      provider: provider.value,
      scope,
      sessionId: reference.sessionId,
      toolCallId: reference.toolCallId,
      ...(Option.isSome(replacedNotes) ? { replacedNotes: replacedNotes.value } : {}),
      ...(Option.isSome(stoppedUndos) ? { stoppedUndos: stoppedUndos.value } : {}),
    }
  })
}

/** `sessions:note-change-state`: where a `save_note` row's change stands now (#622). */
export function readSessionNoteChangeState(args: readonly unknown[]) {
  return Effect.gen(function* () {
    yield* requireArgCount(args, 1)
    const reference = yield* decodeSessionOperationArgument(noteChangeReferenceSchema, args[0])
    const target = yield* changeTarget(reference)
    if (!target) return 'unavailable' satisfies NoteChangeState
    return yield* readNoteChangeState({ ...target, change: reference.change })
  })
}

/** `sessions:revert-note-change`: Undo or Restore from a `save_note` row (#622). */
export function revertSessionNoteChange(args: readonly unknown[]) {
  return Effect.gen(function* () {
    yield* requireArgCount(args, 1)
    const input = yield* decodeSessionOperationArgument(revertNoteChangeInputSchema, args[0])
    const target = yield* changeTarget(input)
    if (!target) {
      const unavailable: RevertNoteChangeResult = {
        state: 'unavailable',
        message: 'Memory is unavailable right now, so nothing changed.',
      }
      return unavailable
    }
    const seenNotes = yield* Effect.serviceOption(SeenNotesStore)
    const settings = yield* (yield* SettingsService).get()
    return yield* revertNoteChange({
      ...target,
      change: input.change,
      action: input.action,
      alwaysLoadedLimit: settings.memoryAlwaysLoadedLimit,
      ...(Option.isSome(seenNotes) ? { seenNotes: seenNotes.value } : {}),
    })
  })
}
