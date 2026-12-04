import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import { SessionId } from '@shared/types/brand'
import { SESSION_CONTROL_CONTRACT_VERSION } from '@shared/types/session-control'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { beforeEach, type Mock } from 'vitest'
import { seedHiveWorker } from '../../../adapters/__tests__/hive-worker-cleanup-fixture'
import {
  archived,
  hiveHostLayer,
  useHiveHostTestContext,
} from '../../../application/__tests__/hive-worker-cleanup-host.test-harness'
import { organizeSession } from '../../../application/session-organization-service'
import { SessionRepository } from '../../../ports/session-repository'
import { hiveSubtreeEffect } from '../hive-subtree'

/**
 * A seeded Hive for the desktop app's Archive, Unarchive and Delete of a Session with its Workers.
 * Archives run through the real Session organization service and SQLite store; deletion, which
 * needs the whole desktop runtime, only records the order the Host is asked in.
 */

export const QUEEN = SessionId('queen')

/** A Queen with Workers `worker-a` and `worker-b`, and `grandchild` under `worker-a`. */
function seedHive(sql: SqlClient.SqlClient) {
  return Effect.gen(function* () {
    yield* seedHiveWorker(sql, { workerId: 'worker-a', state: 'ready_for_review' })
    yield* seedHiveWorker(sql, { workerId: 'worker-b', state: 'working', seedParent: false })
    yield* seedHiveWorker(sql, {
      workerId: 'grandchild',
      parentId: 'worker-a',
      state: 'ready_for_review',
      seedParent: false,
    })
  })
}

/** The user archiving or restoring one Session on its own, as another window or the CLI can. */
export function organizeAlone(operation: 'archive' | 'unarchive', sessionId: string) {
  return organizeSession({
    callerId: 'gui:local-user',
    request: {
      contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
      requestId: `${operation}-${sessionId}`,
      idempotencyKey: `${operation}-${sessionId}`,
      command: { operation, sessionId },
    },
  })
}

export function archiveStates(sql: SqlClient.SqlClient) {
  return Effect.gen(function* () {
    const states: Record<string, boolean> = {}
    for (const id of ['queen', 'worker-a', 'worker-b', 'grandchild']) {
      states[id] = yield* archived(sql, id)
    }
    return states
  })
}

/** Settings > Archived items reading every listed Session as archived. */
export function withArchivedItemStates<A, E, R>(
  sessionIds: readonly string[],
  effect: Effect.Effect<A, E, R>,
) {
  return Effect.gen(function* () {
    const repository = yield* SessionRepository
    return yield* effect.pipe(
      Effect.provideService(
        SessionRepository,
        SessionRepository.of(
          fromPartial({
            ...repository,
            readArchivedItemStates: () =>
              Effect.succeed(new Map(sessionIds.map((id) => [`session:${id}`, 1]))),
          }),
        ),
      ),
    )
  })
}

/**
 * Routes `dispatchMock`, the mocked Local Session dispatcher, to the real organization service,
 * and records each Host command (`archive:worker-a`, `delete:queen`) in order, and in
 * `removingProject` the Sessions deleted as part of removing their project. A deletion of a
 * Session in `refused` fails as the Host refuses a fork source; one in `keptChatFolders` reports
 * that the Chat folder it owned stayed at that path.
 */
export function useHiveRemovalHost(prefix: string, dispatchMock: Mock) {
  const host = useHiveHostTestContext(prefix)
  const log: {
    commands: string[]
    removingProject: string[]
    refused: Set<string>
    keptChatFolders: Map<string, string>
  } = { commands: [], removingProject: [], refused: new Set(), keptChatFolders: new Map() }

  beforeEach(() => {
    log.commands = []
    log.removingProject = []
    log.refused = new Set()
    log.keptChatFolders = new Map()
    dispatchMock.mockImplementation((input) => {
      const { payload } = input
      const { command } = payload.request
      log.commands.push(`${String(command.operation)}:${String(command.sessionId)}`)
      if (command.removingProject === true) log.removingProject.push(String(command.sessionId))
      if (payload.contract === 'session-control-v2') {
        return organizeSession({ callerId: input.caller.callerId, request: payload.request }).pipe(
          Effect.map((response) => ({ contract: 'session-control-v2', response })),
        )
      }
      return log.refused.has(command.sessionId)
        ? Effect.fail(
            new Error('Session deletion was refused because fork fork-1 still depends on it.'),
          )
        : Effect.succeed({
            contract: 'local-ui-v1',
            response: {
              requestId: payload.request.requestId,
              effect: 'session-deleted',
              ...(log.keptChatFolders.has(command.sessionId)
                ? { keptChatFolderPath: log.keptChatFolders.get(command.sessionId) }
                : {}),
            },
          })
    })
  })

  /**
   * Runs `body` against a seeded Hive. Every Host command goes through the dispatcher mock, so
   * the desktop services the real dispatcher would need are never reached.
   */
  function runInHive<A, E, R>(
    name: string,
    body: (sql: SqlClient.SqlClient) => Effect.Effect<A, E, R>,
  ) {
    const scenario = Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* seedHive(sql)
      const repository = SessionRepository.of(
        fromPartial({
          listHiveSubtree: (sessionId: SessionId) =>
            hiveSubtreeEffect(sessionId).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.orDie,
            ),
        }),
      )
      return yield* body(sql).pipe(Effect.provideService(SessionRepository, repository))
    })
    const provided = scenario.pipe(
      Effect.provide(hiveHostLayer(path.join(host.temporaryRoot, `${name}.sqlite`))),
    )
    return Effect.runPromise(fromAny<Effect.Effect<A, unknown>, typeof provided>(provided))
  }

  return { log, runInHive }
}
