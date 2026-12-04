import fs from 'node:fs/promises'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import { LIVE_RUN_STATUSES } from '@shared/domain/running-workers'
import { SessionId } from '@shared/types/brand'
import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import * as Effect from 'effect/Effect'
import { createdSessionId, type HiveToolResult } from './chat-hive-tool-results'
import {
  createProjectSession,
  eventually,
  run,
  type setUpChatHiveHost,
  startPayload,
} from './chat-hive.test-harness'

/** The person's move of a Chat to a project (ADR 0076, issue #577 slice 6). */
export function movePayload(sessionId: string, projectPath: string) {
  return {
    contract: 'local-ui-v1',
    request: {
      requestId: `move-${sessionId}`,
      command: { operation: 'move-to-project', sessionId, projectPath },
    },
  } satisfies LocalSessionCommandPayload
}

/** The person picks a project in the Chat's Move to project dialog. */
export async function moveAsPerson(sessionId: string, projectPath: string) {
  const { dispatchLocalSessionCommand } =
    await import('../../application/local-session-command-dispatcher')
  return run(
    dispatchLocalSessionCommand({
      caller: { callerId: 'gui:local-user' },
      payload: movePayload(sessionId, projectPath),
    }),
  )
}

/**
 * Moves the Chat once its Runs, a Hive wake by its Worker's result included, have ended. An idle
 * Chat is not enough: its Worker's Run can still be going, or have ended with the wake it asks for
 * not started yet.
 */
export async function moveWhenIdle(chatId: string, projectPath: string) {
  await eventually(
    () => hiveIsIdle(chatId),
    `the Runs of Chat ${chatId} and its Workers, and the Hive wake after them, to end`,
  )
  return moveAsPerson(chatId, projectPath)
}

/**
 * Neither the Session nor a Worker of it has a live Run, and the Host has no wake due for it. One
 * transaction holds the Host's only connection, so no Run starts or settles between the reads.
 */
async function hiveIsIdle(sessionId: string) {
  const { SessionOrchestrationUpdateRepository } =
    await import('../../ports/session-orchestration-update-repository')
  return run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const updates = yield* SessionOrchestrationUpdateRepository
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          const live = yield* sql`
            SELECT 1 FROM session_runs
            WHERE status IN ${sql.in([...LIVE_RUN_STATUSES])} AND (session_id = ${sessionId}
              OR session_id IN (
                SELECT child_session_id FROM session_spawn_lineage
                WHERE parent_session_id = ${sessionId}
              ))
            LIMIT 1
          `
          if (live.length > 0) return false
          const wakeDue = yield* (
            updates.parentWakeCandidate?.({ parentSessionId: sessionId }) ??
            Effect.succeed(undefined)
          )
          return wakeDue === undefined
        }),
      )
    }),
  )
}

/** The status of the Session's latest Run, as the sidebar reads it. */
export async function latestRunStatus(sessionId: string) {
  const { listSessionsByIds } = await import('../../store/sessions')
  const [summary] = await listSessionsByIds([SessionId(sessionId)])
  return summary?.latestRun?.status
}

/** The helpers that run the agent, for the Host `setUpChatHiveHost` set up in this file. */
export function chatMoveAgents(chatHive: ReturnType<typeof setUpChatHiveHost>) {
  /** A project OpenWaggle knows: it has a Session. */
  async function knownProject(name: string) {
    const projectPath = path.join(chatHive.host.root, 'projects', name)
    await fs.mkdir(projectPath, { recursive: true })
    await createProjectSession(projectPath)
    return projectPath
  }

  /** Runs one message in `sessionId` and resolves with the folder its agent worked in. */
  async function workingPathOfNextRun(sessionId: string, text: string) {
    const worked = Promise.withResolvers<string>()
    await chatHive.asPerson(startPayload(sessionId, text), async (turn) => {
      if (turn.sessionId === sessionId) worked.resolve(turn.workingPath)
      return 'Done.'
    })
    return worked.promise
  }

  /**
   * The parent's agent spawns a Worker, which shares the parent's Workspace. Each `objective` is a
   * new message: the same one again would replay the first start and run nothing.
   */
  async function spawnWorkerOf(parentId: string, objective = 'Find flights.') {
    const spawned = Promise.withResolvers<HiveToolResult>()
    await chatHive.asPerson(startPayload(parentId, objective), async (turn) => {
      if (turn.sessionId === parentId && !turn.intent.hiveWake) {
        spawned.resolve(await turn.hive({ action: 'spawn', objective }))
      }
      return 'Done.'
    })
    return createdSessionId(await spawned.promise)
  }

  return { knownProject, workingPathOfNextRun, spawnWorkerOf }
}
