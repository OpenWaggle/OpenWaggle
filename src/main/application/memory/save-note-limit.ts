/**
 * The always-loaded limit a `save_note` save must fit (#622 decision 16): a full set refuses the
 * save with what the agent can do about it.
 */
import * as Effect from 'effect/Effect'
import {
  type AlwaysLoadedSaveCheck,
  checkAlwaysLoadedSave,
} from '../../domain/memory/always-loaded-limit'
import type { Note, NoteId, NoteScope } from '../../domain/memory/note'
import { notesInEffect } from '../../domain/memory/notes-in-effect'
import type { AgentKernelMemoryToolResult } from '../../ports/agent-kernel-memory'
import type { MemoryProviderShape } from '../../ports/memory-provider'

/** A full always-loaded set: the agent can shorten, merge or demote the note, and try again. */
function overLimit(check: Extract<AlwaysLoadedSaveCheck, { fits: false }>) {
  const result: AgentKernelMemoryToolResult = {
    text: `The note was not saved: always-loaded notes would take about ${check.neededTokens} tokens, over their limit of ${check.limitTokens} (they take ${check.currentTokens} now). Shorten the note, merge it into a note already saved, or save it with load "on-demand" so search_notes finds it when needed. No note was changed.`,
    details: null,
    isError: true,
  }
  return result
}

/**
 * The result that refuses `note` when it does not fit the always-loaded limit of its scope,
 * without the notes it replaces, or null when it fits; an on-demand note always does.
 */
export function alwaysLoadedRefusal(
  input: {
    readonly provider: MemoryProviderShape
    readonly scope: NoteScope
    /** In tokens. */
    readonly alwaysLoadedLimit: number
  },
  note: Note,
  replaces: readonly NoteId[],
  now: number,
) {
  if (note.load !== 'always') return Effect.succeed(null)
  return input.provider.list({ scope: input.scope, load: 'always' }).pipe(
    Effect.map(({ notes }) => {
      const check = checkAlwaysLoadedSave({
        alwaysLoaded: notesInEffect(notes, now),
        note,
        replaces,
        limitTokens: input.alwaysLoadedLimit,
      })
      return check.fits ? null : overLimit(check)
    }),
  )
}
