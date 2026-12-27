/**
 * Human-readable refusal sentences for Settings > Memory note management (`notes-management.ts`).
 */
import type { MemoryNotesCommandResult } from '@shared/types/memory-notes-page'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import type { AlwaysLoadedSaveCheck } from '../../domain/memory/always-loaded-limit'
import type { Note } from '../../domain/memory/note'
import { COMB_PROVIDER_KEY } from '../../domain/memory/note-provider-ids'
import { MemoryProviderDirectory } from '../../ports/memory-providers'

export const NOTE_GONE_MESSAGE =
  'This note is no longer there: it was changed or deleted somewhere else. The list now shows the notes as they are.'

export const NOTE_UNTIL_REFUSED_MESSAGE =
  'Choose a date that has not passed yet, such as 2026-12-31.'

/** A read-only note (ADR 0097): it can be read, searched and pinned, never changed here. */
export const NOTE_READ_ONLY_MESSAGE =
  'This note is read-only: it can be pinned or unpinned, but only where it is kept can it be changed or deleted.'

export function refusedResult(message: string) {
  const result: MemoryNotesCommandResult = { kind: 'refused', message }
  return result
}

export function shortenedEditMessage(providerName: string) {
  return `This note is longer than Memory shows. Edit it where it is kept, in ${providerName}.`
}

export function shortenedRestoreMessage(providerName: string) {
  return `This note is longer than Memory shows, so it cannot be restored without losing the rest. Restore it where it is kept, in ${providerName}.`
}

/** The human-readable name of `providerKey`, for messages that point to where a note is kept. */
export function providerNameOf(providerKey: string | undefined) {
  return Effect.gen(function* () {
    if (providerKey === undefined || providerKey === COMB_PROVIDER_KEY) return 'Comb'
    const directory = yield* Effect.serviceOption(MemoryProviderDirectory)
    if (Option.isNone(directory)) return 'its provider'
    const registered = yield* directory.value.registered()
    return registered.find((provider) => provider.key === providerKey)?.name ?? 'its provider'
  })
}

export function overLimitMessage(
  check: Extract<AlwaysLoadedSaveCheck, { fits: false }>,
  pin: boolean,
) {
  const action = pin ? 'Pinning this note' : 'This change'
  const remedy = pin
    ? 'Unpin or shorten another note first, or raise the limit above.'
    : 'Shorten the note, or unpin it so the agent finds it by searching.'
  return `${action} would take always-loaded notes to about ${String(check.neededTokens)} tokens, over the limit of ${String(check.limitTokens)}. ${remedy}`
}

/** A restore that failed: nothing changed, or which notes came back before it stopped. */
export function restoreFailedResult(restored: readonly Note[], error: Error) {
  if (restored.length === 0) return refusedResult(`Nothing changed: ${error.message}`)
  const texts = restored.map((note) => `“${note.text}”`).join(', ')
  return refusedResult(
    `Only some notes came back: ${texts}. The others could not be restored: ${error.message} Undo again to restore them.`,
  )
}

/** A note moved to Personal notes that its project's provider would not remove. */
export function stillInProjectResult(failure: Error) {
  return refusedResult(
    `The note is in your Personal notes now, but it is still in the project: ${failure.message}`,
  )
}
