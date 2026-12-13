import type * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import type { SessionControlSessionState } from '../domain/session-control/message-aggregate'

function setProfileField(
  sql: SqlClient.SqlClient,
  state: SessionControlSessionState,
  path: '$.modelId' | '$.thinkingLevel',
  value: string | undefined,
  now: number,
) {
  if (value === undefined) return Effect.void
  return sql`
    UPDATE session_execution_profiles
    SET profile_json = json_set(profile_json, ${path}, ${value}),
        updated_at = ${now}
    WHERE session_id = ${state.sessionId} AND json_valid(profile_json)
  `.pipe(Effect.asVoid)
}

/**
 * A `message` or `start` that set a model or thinking level makes it the Session's, as if chosen
 * there. It is written with the state that admits the starting Run, so the Run and every later one
 * read it, and no other change can land between the admission and the Session setting.
 */
export function persistRunStartSettings(
  sql: SqlClient.SqlClient,
  state: SessionControlSessionState,
  now: number,
) {
  if (state.run.state !== 'starting') return Effect.void
  const { modelId, thinkingLevel } = state.run.intent
  return setProfileField(sql, state, '$.modelId', modelId, now).pipe(
    Effect.andThen(setProfileField(sql, state, '$.thinkingLevel', thinkingLevel, now)),
  )
}
