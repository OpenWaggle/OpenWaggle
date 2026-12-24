import type {
  ChangeRequestLinkedSession,
  ChangeRequestLinkedSessions,
} from '@shared/types/change-request-linked-sessions'
import * as Effect from 'effect/Effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { sessionsLinking } from '../adapters/sqlite-change-request-linking-sessions'
import { repositoryError } from '../adapters/sqlite-change-request-watch-rows'

/*
 * The Sessions that link each of the Pull requests page's rows (issue #702 story 37), and the
 * detail's "Open Session". One query for every key; a key no Session links answers no Sessions.
 * It loads with the pull request tools' module, so it reads the Host's database itself.
 */
export function listChangeRequestLinkedSessions(keys: readonly string[]) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const unique = [...new Set(keys)]
    const rows = yield* sessionsLinking(sql, unique).pipe(
      Effect.mapError(repositoryError('change-request-linking-sessions')),
    )
    const byKey = new Map<string, ChangeRequestLinkedSession[]>(unique.map((key) => [key, []]))
    for (const { key, ...session } of rows) byKey.get(key)?.push(session)
    const answer: ChangeRequestLinkedSessions = {
      requests: [...byKey].map(([key, sessions]) => ({ key, sessions })),
    }
    return answer
  })
}
