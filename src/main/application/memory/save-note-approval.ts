/**
 * What `save_note` does with the user's answer when a change to the notes waited for them (#622
 * decision 15): a save as answered, a removal once approved, and the results the agent reads. A text the user edited is
 * one more note to save: it is scrubbed of secrets (decision 6) like the agent's.
 */
import type { SavedNoteToolDetails } from '@shared/types/memory'
import * as Effect from 'effect/Effect'
import { type Note, normalizeNoteText, type NoteScope } from '../../domain/memory/note'
import {
  type NoteSecretKind,
  removedSecretsNotice,
  scrubNoteForSaving,
} from '../../domain/memory/note-secrets'
import type { AgentKernelMemoryToolResult } from '../../ports/agent-kernel-memory'
import { noteRecord, noteScopeLabel, type RemoveNotesInput, removeNotes } from './note-corrections'
import type { NoteMutationApproval, NoteMutationDecision } from './note-mutation-approval'

export function notSaved(reason: string, action: 'saved' | 'removed' = 'saved') {
  const what = action === 'saved' ? 'The note was not saved' : 'The notes were not removed'
  const result: AgentKernelMemoryToolResult = {
    text: `${what}: ${reason} Tell the user ${action === 'saved' ? 'it was' : 'they were'} not ${action} if they asked for it, and carry on.`,
    details: null,
    isError: true,
  }
  return result
}

const UNANSWERED_REASON = "It needed the user's approval, and the Run ended before they answered."

/**
 * The user declined the change. A correction or removal names the notes it would have changed;
 * they stay as they were.
 */
function declinedResult(
  scope: NoteScope,
  change: { readonly kind: 'save' | 'remove'; readonly text: string },
  noteIds: readonly string[],
) {
  const details: SavedNoteToolDetails = {
    kind: 'declined',
    change: change.kind,
    scope: scope.kind,
    text: change.text,
    ...(noteIds.length === 0 ? {} : { noteIds }),
  }
  const result: AgentKernelMemoryToolResult = {
    text:
      change.kind === 'save'
        ? 'The user chose not to save this note, so nothing was saved. Do not save it again unless they ask.'
        : 'The user chose not to remove these notes, so they stay as they were. Do not remove them unless they ask again.',
    details,
  }
  return result
}

/** The note text to save after the user's answer, or the result to return instead of saving. */
export type AnsweredSave =
  | {
      readonly ok: true
      readonly text: string
      /** The secrets removed before saving, from the agent's text, details and the user's edit. */
      readonly removedSecrets: readonly NoteSecretKind[]
      readonly confirmed: boolean
      readonly edited: boolean
    }
  | { readonly ok: false; readonly result: AgentKernelMemoryToolResult }

/** The text the agent asked to save, already scrubbed, and what scrubbing removed. */
export interface ProposedSave {
  readonly scope: NoteScope
  readonly text: string
  readonly removedSecrets: readonly NoteSecretKind[]
  /** The notes the save would replace. */
  readonly replaces: readonly string[]
}

/** The user's own wording, scrubbed; it never reaches the provider with a secret in it. */
function editedSave(proposed: ProposedSave, editedText: string) {
  const edited = normalizeNoteText(editedText)
  if (!edited.ok) {
    return {
      ok: false,
      result: notSaved(`The user's edit cannot be saved: ${edited.reason}`),
    } satisfies AnsweredSave
  }
  const scrubbed = scrubNoteForSaving({ text: edited.text })
  if (!scrubbed.ok) {
    return {
      ok: false,
      result: notSaved(`The user's edit cannot be saved: ${scrubbed.reason}`),
    } satisfies AnsweredSave
  }
  return {
    ok: true,
    text: scrubbed.content.text,
    removedSecrets: [...new Set([...proposed.removedSecrets, ...scrubbed.removed])],
    confirmed: true,
    // Spacing the one-line form removes is not an edit.
    edited: scrubbed.content.text !== proposed.text,
  } satisfies AnsweredSave
}

export function answeredSave(proposed: ProposedSave, decision: NoteMutationDecision) {
  const { text, removedSecrets } = proposed
  if (decision.kind === 'go-ahead') {
    return {
      ok: true,
      text,
      removedSecrets,
      confirmed: false,
      edited: false,
    } satisfies AnsweredSave
  }
  if (decision.kind === 'declined') {
    return {
      ok: false,
      result: declinedResult(proposed.scope, { kind: 'save', text }, proposed.replaces),
    } satisfies AnsweredSave
  }
  if (decision.kind === 'unanswered') {
    return { ok: false, result: notSaved(UNANSWERED_REASON) } satisfies AnsweredSave
  }
  if (decision.editedText === undefined) {
    return { ok: true, text, removedSecrets, confirmed: true, edited: false } satisfies AnsweredSave
  }
  return editedSave(proposed, decision.editedText)
}

export function savedResult(
  scope: NoteScope,
  note: Note,
  replaced: readonly Note[],
  answer: Extract<AnsweredSave, { ok: true }>,
) {
  const details: SavedNoteToolDetails = {
    kind: 'saved',
    scope: scope.kind,
    noteId: note.id,
    text: note.text,
    load: note.load,
    ...(note.expiresAt === undefined ? {} : { expiresAt: note.expiresAt }),
    ...(replaced.length === 0 ? {} : { replaced: replaced.map(noteRecord) }),
    ...(answer.confirmed ? { confirmedByUser: true } : {}),
    ...(answer.edited ? { editedByUser: true } : {}),
    ...(answer.removedSecrets.length === 0 ? {} : { removedSecrets: answer.removedSecrets }),
    note: noteRecord(note),
  }
  const approval = answer.edited
    ? 'The user edited this note and approved it; use their wording. '
    : answer.confirmed
      ? 'The user approved this note. '
      : ''
  const verb = replaced.length === 0 ? 'Saved to' : 'Updated in'
  const replacing =
    replaced.length === 0 ? '' : ` It replaces ${replaced.map((old) => old.id).join(', ')}.`
  const notice = removedSecretsNotice(answer.removedSecrets)
  const result: AgentKernelMemoryToolResult = {
    text: [
      `${approval}${verb} ${noteScopeLabel(scope)} as ${note.id}: ${note.text}${replacing}`,
      notice,
    ]
      .filter(Boolean)
      .join('\n'),
    details,
  }
  return result
}

/** Removing notes waits for the user like a save (decision 15); nothing goes until they approve. */
export function removeNotesAfterApproval(
  input: Omit<RemoveNotesInput, 'confirmedByUser'> & { readonly approval: NoteMutationApproval },
) {
  return Effect.gen(function* () {
    const texts = input.notes.map((note) => note.text)
    const decision = yield* Effect.promise(() => input.approval.decide({ kind: 'remove', texts }))
    if (decision.kind === 'declined') {
      return declinedResult(
        input.scope,
        { kind: 'remove', text: texts.join('\n') },
        input.notes.map((note) => note.id),
      )
    }
    if (decision.kind === 'unanswered') return notSaved(UNANSWERED_REASON, 'removed')
    return yield* removeNotes({
      provider: input.provider,
      scope: input.scope,
      notes: input.notes,
      confirmedByUser: decision.kind === 'approved',
      ...(input.onWritten ? { onWritten: input.onWritten } : {}),
    })
  })
}
