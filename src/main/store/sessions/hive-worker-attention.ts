import type * as SqlClient from 'effect/sql/SqlClient'
import { hiveNextActor } from '@shared/domain/hive-next-actor'
import { SessionId } from '@shared/types/brand'
import type { HivePendingRequest } from '@shared/types/hive-next-actor'
import type { SessionSummary } from '@shared/types/session'
import type { HiveWorkerAttention } from '@shared/types/session-worker-runs'
import * as Effect from 'effect/Effect'
import { loadHiveNextActorFacts } from '../../adapters/sqlite-hive-next-actor-facts'

interface HiveMemberRow {
  readonly session_id: string
  readonly parent_session_id: string
  readonly hive_root_session_id: string
}

/**
 * The Workers each Hive root's sidebar line reports (ADR 0059), by root: live Spawn-lineage
 * Workers at any depth whose next actor is the person, and its direct Workers whose next actor is
 * it. The stored facts load in one query and parked requests come from the Host, by the one rule
 * the Hive panel's groups use, so the line and the panel never disagree.
 */
function loadHiveWorkerAttention(
  sql: SqlClient.SqlClient,
  rootIds: readonly string[],
  pendingRequests: ReadonlyMap<string, HivePendingRequest>,
) {
  return Effect.gen(function* () {
    const byRoot = new Map<string, HiveWorkerAttention>()
    if (rootIds.length === 0) return byRoot
    const members = yield* sql<HiveMemberRow>`
      SELECT live.child_session_id AS session_id, live.parent_session_id,
        live.hive_root_session_id
      FROM session_spawn_lineage AS live
      JOIN sessions ON sessions.id = live.child_session_id
      WHERE live.hive_root_session_id IN ${sql.in(rootIds)}
        AND live.child_session_id != live.hive_root_session_id
        AND sessions.archived = 0
    `
    const facts = yield* loadHiveNextActorFacts(
      sql,
      members.map((member) => member.session_id),
    )
    for (const member of members) {
      const next = hiveNextActor({
        ...facts.get(member.session_id),
        pendingRequest: pendingRequests.get(member.session_id) ?? null,
      })?.nextActor
      const needsYou = next === 'user'
      // "Waiting for ‹Queen›" names her, so it counts only the Workers she spawned herself.
      const waits = next === 'parent' && member.parent_session_id === member.hive_root_session_id
      if (!needsYou && !waits) continue
      const current = byRoot.get(member.hive_root_session_id) ?? {
        needYouSessionIds: [],
        waitingSessionIds: [],
      }
      const id = SessionId(member.session_id)
      byRoot.set(member.hive_root_session_id, {
        needYouSessionIds: needsYou
          ? [...current.needYouSessionIds, id]
          : current.needYouSessionIds,
        waitingSessionIds: waits ? [...current.waitingSessionIds, id] : current.waitingSessionIds,
      })
    }
    return byRoot
  })
}

/**
 * Adds `lineage.workerAttention` to each Hive root among `sessions` with a Worker that needs the
 * person or waits for it, so the sidebar reports them without loading a Worker (ADR 0051,
 * amended 2026-12-22).
 */
export function attachHiveWorkerAttention(
  sql: SqlClient.SqlClient,
  sessions: readonly SessionSummary[],
  pendingRequests: ReadonlyMap<string, HivePendingRequest>,
) {
  return Effect.gen(function* () {
    const rootIds = sessions
      .filter((session) => session.lineage?.role === 'queen')
      .map((session) => String(session.id))
    const byRoot = yield* loadHiveWorkerAttention(sql, rootIds, pendingRequests)
    if (byRoot.size === 0) return sessions
    return sessions.map((session) => {
      const workerAttention = byRoot.get(String(session.id))
      return workerAttention && session.lineage
        ? { ...session, lineage: { ...session.lineage, workerAttention } }
        : session
    })
  })
}
