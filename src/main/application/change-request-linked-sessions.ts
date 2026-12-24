import type {
  ChangeRequestLinkedSession,
  ChangeRequestLinkedSessions,
} from '@shared/types/change-request-linked-sessions'
import * as Effect from 'effect/Effect'
import { LinkedChangeRequestRepository } from '../ports/linked-change-request-repository'

/*
 * The Sessions that link each of the Pull requests page's rows (issue #702 story 37), and the
 * detail's "Open Session". One query for every key; a key no Session links answers no Sessions.
 */
export function listChangeRequestLinkedSessions(keys: readonly string[]) {
  return Effect.gen(function* () {
    const repository = yield* LinkedChangeRequestRepository
    const unique = [...new Set(keys)]
    const rows = yield* repository.sessionsLinking(unique)
    const byKey = new Map<string, ChangeRequestLinkedSession[]>(unique.map((key) => [key, []]))
    for (const { key, ...session } of rows) byKey.get(key)?.push(session)
    const answer: ChangeRequestLinkedSessions = {
      requests: [...byKey].map(([key, sessions]) => ({ key, sessions })),
    }
    return answer
  })
}
