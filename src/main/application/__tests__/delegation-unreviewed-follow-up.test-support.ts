import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import type { SessionTargetedControlMutationRequest } from '@shared/types/session-control'
import * as Effect from 'effect/Effect'
import type * as Layer from 'effect/Layer'
import { afterEach, beforeEach } from 'vitest'
import { seedHiveWorker } from '../../adapters/__tests__/hive-worker-cleanup-fixture'
import type { SessionControlRunExecutorShape } from '../../ports/session-control-run-executor'
import { installHiveParentWakeHandler } from '../hive-parent-wake-request'
import {
  commandHostLayer,
  controlCommandAs,
  seedQueenAuthority,
  useHiveHostTestContext,
} from './hive-worker-cleanup-host.test-harness'

const MORE_WORK = 'Now check the error path too.'

/** What a test body may use from the command Host. */
export type HostContext = Layer.Success<ReturnType<typeof commandHostLayer>>

/** The parent (or whoever `callerId` is) sends the Worker more work. */
export function sendWorkAs(
  callerId: string,
  key: string,
  operation: 'follow-up' | 'message' = 'follow-up',
) {
  const command: SessionTargetedControlMutationRequest['command'] = {
    operation,
    sessionId: 'worker',
    input: { text: MORE_WORK, attachmentIds: [] },
  }
  return controlCommandAs(callerId, key, command)
}

/** The Worker updates waiting for the Queen, oldest first. */
export function pendingUpdates(sql: SqlClient.SqlClient) {
  return sql<{ readonly state: string; readonly kind: string; readonly source_run_id: string }>`
    SELECT state, kind, source_run_id FROM session_orchestration_updates
    WHERE parent_session_id = ${'queen'} AND status = ${'pending'}
    ORDER BY created_at, rowid
  `
}

/**
 * A Hive whose Worker's result waits for review (`ready_for_review`, revision 1) and whose idle
 * Queen may be woken for the person. Records the Queens each wake is requested for.
 */
export function useUnreviewedWorkerHost(prefix: string) {
  const host = useHiveHostTestContext(prefix)
  const wakeRequests: string[] = []
  let releaseWakeHandler: (() => void) | undefined
  beforeEach(() => {
    wakeRequests.length = 0
    releaseWakeHandler = installHiveParentWakeHandler((request) => {
      wakeRequests.push(request.parentSessionId)
    })
  })
  afterEach(() => releaseWakeHandler?.())

  function run<A, E>(
    name: string,
    executor: SessionControlRunExecutorShape,
    body: (sql: SqlClient.SqlClient) => Effect.Effect<A, E, HostContext>,
  ) {
    return Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* seedHiveWorker(sql, { state: 'ready_for_review' })
        yield* seedQueenAuthority(sql, host.temporaryRoot)
        // The wake candidate reads the column the Session Control test schema leaves out.
        yield* sql.unsafe('ALTER TABLE sessions ADD COLUMN pi_session_file TEXT')
        // The person started the Queen's last Run, so a wake may act for them.
        yield* sql`
          UPDATE session_runs SET intent_json = ${JSON.stringify({ callerId: 'gui:local-user' })}
          WHERE id = ${'run-queen'}
        `
        return yield* body(sql)
      }).pipe(Effect.provide(commandHostLayer(path.join(host.temporaryRoot, name), executor))),
    )
  }

  return { wakeRequests, run }
}
