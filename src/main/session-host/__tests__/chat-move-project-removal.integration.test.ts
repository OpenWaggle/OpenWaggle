import { SessionId } from '@shared/types/brand'
import { SESSION_QUERY_CONTRACT_VERSION } from '@shared/types/session-query'
import { describe, expect, it, vi } from 'vitest'
import { createChat, run, sessionDetail, setUpChatHiveHost } from './chat-hive.test-harness'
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
})
