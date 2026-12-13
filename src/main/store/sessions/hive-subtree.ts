import * as SqlClient from 'effect/sql/SqlClient'
import { LIVE_RUN_STATUSES } from '@shared/domain/running-workers'
import { SessionId } from '@shared/types/brand'
import type { DelegationState } from '@shared/types/session-collaboration'
import * as Effect from 'effect/Effect'
import {
  type HiveSubtreeMember,
  hiveArchiveIdempotencyPrefix,
} from '../../ports/session-repository'
import { runStoreEffect } from '../store-runtime'

/**
 * Far deeper than any Hive gets; it only bounds the recursion should lineage ever hold a cycle,
 * which a recursive query carrying the depth would otherwise follow forever.
 */
const MAX_HIVE_SUBTREE_DEPTH = 256
// The root is never read again as a Worker of its own subtree, so it always stays at depth 0.

interface HiveSubtreeRow {
  readonly session_id: string
  readonly parent_session_id: string | null
  readonly depth: number
  readonly archived: number
  readonly latest_operation: string | null
  readonly latest_idempotency_key: string | null
  readonly live_run: number
  readonly delegation_state: DelegationState | null
  readonly historical: number
}

/**
 * The Session and every Worker under it. Spawn lineage is the Hive; retired task-runner lineage
 * (`session_lineage`) is read too, because it blocks deleting its parent just the same. A Session
 * reached at two depths keeps the deeper one, so each Worker stays deeper than its parent. Its
 * Delegation state and whether it is historical are read as the Session list reads them.
 */
export function hiveSubtreeEffect(sessionId: SessionId) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const prefix = hiveArchiveIdempotencyPrefix(sessionId)
    const rows = yield* sql<HiveSubtreeRow>`
      WITH RECURSIVE subtree(session_id, parent_session_id, depth) AS (
        SELECT ${sessionId}, NULL, 0
        UNION
        SELECT lineage.child_session_id, lineage.parent_session_id, subtree.depth + 1
        FROM session_spawn_lineage AS lineage
        JOIN subtree ON lineage.parent_session_id = subtree.session_id
        WHERE subtree.depth < ${MAX_HIVE_SUBTREE_DEPTH} AND lineage.child_session_id <> ${sessionId}
        UNION
        SELECT historical.session_id, historical.parent_session_id, subtree.depth + 1
        FROM session_lineage AS historical
        JOIN subtree ON historical.parent_session_id = subtree.session_id
        WHERE subtree.depth < ${MAX_HIVE_SUBTREE_DEPTH} AND historical.session_id <> ${sessionId}
      ),
      members AS (
        -- SQLite takes a bare column from the row MAX() picks: the parent on the deepest path.
        SELECT session_id, parent_session_id, MAX(depth) AS depth
        FROM subtree
        GROUP BY session_id
      )
      SELECT members.session_id, members.parent_session_id, members.depth, sessions.archived,
        latest.operation AS latest_operation, latest.idempotency_key AS latest_idempotency_key,
        EXISTS (
          SELECT 1 FROM session_runs AS runs
          WHERE runs.session_id = members.session_id
            AND runs.status IN ${sql.in([...LIVE_RUN_STATUSES])}
        ) AS live_run,
        COALESCE(delegations.state, legacy.delegation_state) AS delegation_state,
        (legacy.session_id IS NOT NULL AND spawn.child_session_id IS NULL) AS historical
      FROM members
      JOIN sessions ON sessions.id = members.session_id
      LEFT JOIN session_spawn_lineage AS spawn ON spawn.child_session_id = members.session_id
      LEFT JOIN session_lineage AS legacy ON legacy.session_id = members.session_id
      LEFT JOIN delegation_contracts AS delegations
        ON delegations.child_session_id = members.session_id
      LEFT JOIN session_operations AS latest ON latest.id = (
        SELECT operations.id FROM session_operations AS operations
        WHERE operations.target_scope = members.session_id
          AND operations.operation IN (${'archive'}, ${'unarchive'})
          AND operations.status = ${'completed'}
          AND json_extract(operations.outcome_json, '$.effect')
            IN (${'session-archived'}, ${'session-unarchived'})
        ORDER BY operations.id DESC
        LIMIT 1
      )
      ORDER BY members.depth, members.session_id
    `
    return rows.map(
      (row) =>
        ({
          sessionId: SessionId(row.session_id),
          parentSessionId: row.parent_session_id === null ? null : SessionId(row.parent_session_id),
          depth: row.depth,
          archived: row.archived === 1,
          archivedWithRoot:
            row.archived === 1 &&
            row.latest_operation === 'archive' &&
            row.latest_idempotency_key?.startsWith(prefix) === true,
          liveRun: row.live_run === 1,
          delegationState: row.delegation_state,
          historical: row.historical === 1,
        }) satisfies HiveSubtreeMember,
    )
  })
}

export async function listHiveSubtree(sessionId: SessionId) {
  return runStoreEffect(hiveSubtreeEffect(sessionId))
}
