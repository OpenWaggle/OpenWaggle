import { LIVE_RUN_STATUSES } from '@shared/domain/running-workers'
import { SessionId } from '@shared/types/brand'
import { SESSION_QUERY_CONTRACT_VERSION } from '@shared/types/session-query'
import { describe, expect, it, vi } from 'vitest'
import { createdSessionId, type HiveToolResult } from './chat-hive-tool-results'
import {
  createChat,
  eventually,
  run,
  runSql,
  sessionDetail,
  setUpChatHiveHost,
  startPayload,
} from './chat-hive.test-harness'
import { chatMoveAgents, moveWhenIdle } from './chat-move.test-support'

/**
 * Remove project deletes the Sessions in the project, and a Chat moved there left its earlier
 * Workers in its Chat folder, in no project (ADR 0076). Remove project used to fail on such a Chat:
 * it deleted the Chat alone, and the Host refuses to delete a Session with Workers.
 */

const { state, getPathMock, trash } = vi.hoisted(() => {
  const items: string[] = []
  return { state: { userDataDir: '' }, getPathMock: vi.fn(() => ''), trash: { items } }
})

getPathMock.mockImplementation(() => state.userDataDir)

vi.mock('electron', () => ({
  app: { getPath: getPathMock },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value, 'utf8'),
    decryptString: (value: Buffer) => value.toString('utf8'),
  },
  shell: {
    /** The operating system's Trash, which takes the item out of the way. */
    trashItem: async (target: string) => {
      trash.items.push(target)
      const { rm } = await import('node:fs/promises')
      await rm(target, { recursive: true })
    },
  },
}))

const chatHive = setUpChatHiveHost(state)
const { knownProject, spawnWorkerOf } = chatMoveAgents(chatHive)

/** The Sessions the sidebar lists in the project, archived ones included, as Remove project reads them. */
async function projectSessionIds(projectPath: string) {
  const { dispatchLocalSessionCommand } =
    await import('../../application/local-session-command-dispatcher')
  const ids: string[] = []
  for (const archived of [false, true]) {
    const result = await run(
      dispatchLocalSessionCommand({
        caller: { callerId: 'gui:local-user' },
        payload: {
          contract: 'session-query-v2',
          request: {
            contractVersion: SESSION_QUERY_CONTRACT_VERSION,
            requestId: `project-sessions-${String(archived)}`,
            query: { operation: 'list', projectPath, archived, limit: 100 },
          },
        },
      }),
    )
    if (result.contract !== 'session-query-v2' || !('sessions' in result.response.outcome)) {
      throw new Error(`The project's Sessions were not listed: ${JSON.stringify(result)}`)
    }
    ids.push(...result.response.outcome.sessions.map((session) => session.sessionId))
  }
  return ids
}

/** `sessions:delete` as Remove project sends it for each of the project's Sessions. */
async function deleteAsProjectRemoval(sessionId: string) {
  const { dispatchHostBackedSessionGuiOperation } =
    await import('../../application/host-ui-session-operation-dispatcher')
  return run(
    dispatchHostBackedSessionGuiOperation('sessions:delete', [
      sessionId,
      { removingProject: true },
    ]),
  )
}

async function sessionsLeft(sessionIds: readonly string[]) {
  const { listSessionsByIds } = await import('../../store/sessions')
  const sessions = await listSessionsByIds(sessionIds.map((id) => SessionId(id)))
  return sessions.map((session) => String(session.id))
}

/** The Sessions among `sessionIds` that are archived. */
async function archivedAmong(sessionIds: readonly string[]) {
  const { listSessionsByIds } = await import('../../store/sessions')
  const sessions = await listSessionsByIds(sessionIds.map((id) => SessionId(id)))
  return sessions.filter((session) => session.archived === true).map((session) => session.id)
}

async function hasLiveRun(sessionId: string) {
  const rows = await runSql(
    (sql) => sql`
      SELECT 1 FROM session_runs
      WHERE session_id = ${sessionId} AND status IN ${sql.in([...LIVE_RUN_STATUSES])}
    `,
  )
  return rows.length > 0
}

describe('Removing the project a Chat with Workers moved to', () => {
  it('deletes the moved Chat with the Workers it left in its Chat folder, then trashes the folder', async () => {
    trash.items = []
    const project = await knownProject('gosafe')
    const chatId = await createChat('Plan the trip to Lisbon')
    const earlierWorker = await spawnWorkerOf(chatId)
    const chatFolder = (await sessionDetail(chatId)).chatFolderPath
    await moveWhenIdle(chatId, project)

    const listed = await projectSessionIds(project)
    expect(listed).toContain(chatId)
    expect(listed).not.toContain(earlierWorker)
    for (const sessionId of listed) await deleteAsProjectRemoval(sessionId)

    expect(await sessionsLeft([chatId, earlierWorker])).toEqual([])
    expect(trash.items).toEqual([chatFolder])
  })

  // The person confirms the Sessions Remove project deletes before it deletes any. Deleting the
  // moved Chat archived, stopped and deleted a Worker its Run spawned after that (PR #580).
  it('keeps the moved Chat and its Workers while a Worker it spawned since is running', async () => {
    const project = await knownProject('gosafe')
    const chatId = await createChat('Plan the trip to Porto')
    const earlierWorker = await spawnWorkerOf(chatId)
    await moveWhenIdle(chatId, project)
    const spawned = Promise.withResolvers<HiveToolResult>()
    const finish = Promise.withResolvers<void>()
    await chatHive.asPerson(startPayload(chatId, 'Book the hotel.'), async (turn) => {
      // The Worker works until the test is done with it.
      if (turn.sessionId !== chatId) {
        await finish.promise
        return 'Done.'
      }
      if (!turn.intent.hiveWake) {
        spawned.resolve(await turn.hive({ action: 'spawn', objective: 'Book the hotel.' }))
      }
      return 'Done.'
    })
    const laterWorker = createdSessionId(await spawned.promise)

    try {
      await eventually(
        async () => !(await hasLiveRun(chatId)) && (await hasLiveRun(laterWorker)),
        `the Run of Chat ${chatId} to end, with Worker ${laterWorker} running`,
      )
      await expect(deleteAsProjectRemoval(chatId)).rejects.toThrow(
        'A Worker under this session is still working',
      )
      expect(await sessionsLeft([chatId, earlierWorker, laterWorker])).toHaveLength(3)
      expect(await archivedAmong([chatId, earlierWorker, laterWorker])).toEqual([])
    } finally {
      finish.resolve()
    }
  })
})
