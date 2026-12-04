import fs from 'node:fs/promises'
import path from 'node:path'
import { SessionId } from '@shared/types/brand'
import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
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

/** Moves the Chat once its Runs, a Hive wake by its Worker's result included, have ended. */
export function moveWhenIdle(chatId: string, projectPath: string) {
  return eventually(() =>
    moveAsPerson(chatId, projectPath).then(
      () => true,
      (error: unknown) => {
        if (error instanceof Error && 'code' in error && error.code === 'session_not_idle') {
          return false
        }
        throw error
      },
    ),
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
