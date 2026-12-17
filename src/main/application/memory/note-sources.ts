/**
 * Where notes came from, for the notes page (#622 decisions 9 and 20): the Session each note was
 * saved from, or that it was deleted since. Deleting a Session keeps its notes by default, so a
 * note can name a Session that is gone; its line then reads "From a deleted Chat".
 */
import { isChatSession } from '@shared/domain/chat-session'
import { SessionId } from '@shared/types/brand'
import type { NoteSource } from '@shared/types/memory'
import * as Effect from 'effect/Effect'
import { SessionRepository } from '../../ports/session-repository'

/**
 * The source of each Session ID, keyed by it. A Session the store no longer holds is
 * `deleted-session`. Fails only when the Sessions cannot be read.
 */
export function noteSourcesOf(sessionIds: readonly string[]) {
  return Effect.gen(function* () {
    const unique = [...new Set(sessionIds)]
    const sources = new Map<string, NoteSource>()
    if (unique.length === 0) return sources
    const sessions = yield* (yield* SessionRepository).listByIds(unique.map(SessionId))
    const found = new Map(sessions.map((session) => [String(session.id), session]))
    for (const sessionId of unique) {
      const session = found.get(sessionId)
      sources.set(
        sessionId,
        session
          ? { kind: 'session', sessionId, title: session.title, chat: isChatSession(session) }
          : { kind: 'deleted-session', sessionId },
      )
    }
    return sources
  })
}
