import type * as SqlClient from 'effect/sql/SqlClient'
import type { MessageSenderOrigin } from '@shared/types/agent'
import * as Effect from 'effect/Effect'
import { resolveMessageSenderOrigin } from '../domain/session-control/message-sender-origin'
import {
  callerProfileId,
  parseSessionAgentCallerId,
} from '../domain/session-control/root-session-project-reach'

interface SenderSessionRow {
  readonly title: string | null
  readonly parent_session_id: string | null
}

interface SenderProfileRow {
  readonly name: string | null
}

interface HiveRootRow {
  readonly hive_root_session_id: string | null
}

/**
 * Resolves a Run's non-desktop message sender with its Session title or CLI profile name.
 * Desktop composer (`gui:local-user`), CLI, MCP, and Queen callers issue zero extra SQL queries.
 */
export function loadRunSenderOrigin(
  sql: SqlClient.SqlClient,
  input: {
    readonly callerId: string | null | undefined
    readonly targetHiveRootSessionId: string | null
  },
) {
  return Effect.gen(function* () {
    const callerId = input.callerId?.trim()
    if (!callerId) return undefined

    const agent = parseSessionAgentCallerId(callerId)
    if (agent && agent.sessionId !== input.targetHiveRootSessionId) {
      const rows = yield* sql<SenderSessionRow>`
        SELECT
          sessions.title,
          session_spawn_lineage.parent_session_id
        FROM sessions
        LEFT JOIN session_spawn_lineage
          ON session_spawn_lineage.child_session_id = sessions.id
        WHERE sessions.id = ${agent.sessionId}
        LIMIT 1
      `
      const row = rows[0]
      return resolveMessageSenderOrigin({
        callerId,
        targetHiveRootSessionId: input.targetHiveRootSessionId,
        ...(row
          ? { senderSession: { title: row.title, isWorker: row.parent_session_id !== null } }
          : {}),
      })
    }

    const profileId = callerProfileId(callerId)
    if (profileId !== undefined) {
      const rows = yield* sql<SenderProfileRow>`
        SELECT name FROM session_client_profiles WHERE id = ${profileId} LIMIT 1
      `
      return resolveMessageSenderOrigin({
        callerId,
        targetHiveRootSessionId: input.targetHiveRootSessionId,
        ...(rows[0] ? { profileName: rows[0].name } : {}),
      })
    }

    const sender: MessageSenderOrigin | undefined = resolveMessageSenderOrigin({
      callerId,
      targetHiveRootSessionId: input.targetHiveRootSessionId,
    })
    return sender
  })
}

/**
 * Resolves a steer or promoted Follow-up's sender against the target Session's Hive root and
 * durable session/profile names, matching `loadRunSenderOrigin`.
 */
export function loadSteerSenderOrigin(
  sql: SqlClient.SqlClient,
  input: { readonly sessionId: string; readonly callerId: string },
) {
  return Effect.gen(function* () {
    const agent = parseSessionAgentCallerId(input.callerId.trim())
    let targetHiveRootSessionId: string | null = null
    if (agent) {
      const rows = yield* sql<HiveRootRow>`
        SELECT hive_root_session_id
        FROM session_spawn_lineage
        WHERE child_session_id = ${input.sessionId}
        LIMIT 1
      `
      targetHiveRootSessionId = rows[0]?.hive_root_session_id ?? null
    }
    return yield* loadRunSenderOrigin(sql, {
      callerId: input.callerId,
      targetHiveRootSessionId,
    })
  })
}
