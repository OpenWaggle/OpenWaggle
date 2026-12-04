import fs from 'node:fs/promises'
import path from 'node:path'
import { isChatSession } from '@shared/domain/chat-session'
import { describe, expect, it, vi } from 'vitest'
import {
  createdSessionId,
  type HiveToolResult,
  spawnedDelegationId,
} from './chat-hive-tool-results'
import {
  createChat,
  eventually,
  run,
  runSql,
  sessionDetail,
  setUpChatHiveHost,
  startPayload,
} from './chat-hive.test-harness'

/** A Chat's agent spawns Workers with the Hive tool (ADR 0075, issue #577 slice 7). */

const { state, getPathMock } = vi.hoisted(() => ({
  state: { userDataDir: '' },
  getPathMock: vi.fn(() => ''),
}))

getPathMock.mockImplementation(() => state.userDataDir)

vi.mock('electron', () => ({
  app: { getPath: getPathMock },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value, 'utf8'),
    decryptString: (value: Buffer) => value.toString('utf8'),
  },
}))

const chatHive = setUpChatHiveHost(state)

/** Which Sessions own a Chat folder; no Session interface shows ownership yet (slice 4 reads it). */
function chatFolderOwners() {
  return runSql(
    (sql) => sql<{ readonly session_id: string }>`SELECT session_id FROM session_chat_folders`,
  ).then((rows) => rows.map((row) => row.session_id))
}

/** The person deletes a Session from the sidebar's menu. */
async function deleteAsPerson(sessionId: string) {
  const { dispatchLocalSessionCommand } =
    await import('../../application/local-session-command-dispatcher')
  await run(
    dispatchLocalSessionCommand({
      caller: { callerId: 'gui:local-user' },
      payload: {
        contract: 'local-ui-v1',
        request: { requestId: `delete-${sessionId}`, command: { operation: 'delete', sessionId } },
      },
    }),
  )
  await expect(sessionDetail(sessionId)).rejects.toThrow(`No Session ${sessionId}.`)
}

describe('Workers in a Chat', () => {
  it('spawns Workers, and Workers of Workers, with no project in the Chat folder they do not own', async () => {
    const chatId = await createChat('Plan the trip to Lisbon')
    const spawns = new Map<string, Promise<HiveToolResult>>()
    const grandchild = Promise.withResolvers<HiveToolResult>()

    await chatHive.asPerson(startPayload(chatId, 'Find flights.'), async (turn) => {
      if (turn.sessionId === chatId) {
        spawns.set(chatId, turn.hive({ action: 'spawn', objective: 'Find flights.' }))
        await spawns.get(chatId)
        return 'Spawned a Worker.'
      }
      if (!spawns.has(turn.sessionId)) {
        const spawned = turn.hive({ action: 'spawn', objective: 'Compare two airlines.' })
        spawns.set(turn.sessionId, spawned)
        grandchild.resolve(await spawned)
      }
      return 'Done.'
    })
    const worker = createdSessionId((await spawns.get(chatId)) ?? (await grandchild.promise))
    const workerOfWorker = createdSessionId(await grandchild.promise)

    const chat = await sessionDetail(chatId)
    for (const sessionId of [worker, workerOfWorker]) {
      const detail = await sessionDetail(sessionId)
      expect(detail).toMatchObject({ projectPath: null, chatFolderPath: chat.chatFolderPath })
      expect(isChatSession(detail)).toBe(true)
    }
    expect(await chatFolderOwners()).toEqual([chatId])
  })

  it("delivers a Worker's result to the Chat, which accepts it, and cleanup and deletion leave the Chat folder", async () => {
    const chatId = await createChat('Plan the trip to Lisbon')
    const spawned = Promise.withResolvers<HiveToolResult>()
    const accepted = Promise.withResolvers<HiveToolResult>()

    await chatHive.asPerson(startPayload(chatId, 'Find flights.'), async (turn) => {
      if (turn.sessionId !== chatId) {
        await fs.writeFile(path.join(turn.workingPath, 'flights.md'), 'TAP 1:05 pm\n')
        return 'Wrote flights.md with one flight.'
      }
      if (!turn.intent.hiveWake) {
        spawned.resolve(await turn.hive({ action: 'spawn', objective: 'Find flights.' }))
        return 'A Worker is looking.'
      }
      const delegationId = spawnedDelegationId(await spawned.promise)
      accepted.resolve(
        await turn.hive({ action: 'delegation_accept', delegationId, submissionRevision: 1 }),
      )
      return 'Accepted the flights.'
    })

    const workerId = createdSessionId(await spawned.promise)
    expect((await accepted.promise).isError).toBe(false)
    await eventually(async () => (await sessionDetail(workerId)).archived === true)
    const chat = await sessionDetail(chatId)
    expect(chat.chatFolderPath).toBeDefined()
    expect(await fs.readFile(path.join(chat.chatFolderPath ?? '', 'flights.md'), 'utf8')).toBe(
      'TAP 1:05 pm\n',
    )
    expect(await chatFolderOwners()).toEqual([chatId])

    await deleteAsPerson(workerId)
    expect(await sessionDetail(chatId)).toMatchObject({ chatFolderPath: chat.chatFolderPath })
    expect(await fs.readFile(path.join(chat.chatFolderPath ?? '', 'flights.md'), 'utf8')).toBe(
      'TAP 1:05 pm\n',
    )
  })

  it.each(['new-worktree', 'local'])(
    'refuses a %s Workspace for a Worker of a Chat, saying a Chat has no repository',
    async (workspace) => {
      const chatId = await createChat('Sort my receipts')
      const refused = Promise.withResolvers<HiveToolResult>()

      await chatHive.asPerson(startPayload(chatId, 'Sort them.'), async (turn) => {
        refused.resolve(await turn.hive({ action: 'spawn', objective: 'Sort.', workspace }))
        return 'Could not spawn.'
      })

      const result = await refused.promise
      expect(result.isError).toBe(true)
      expect(result.text).toContain(
        `A Chat has no repository, so its Worker cannot use the ${workspace} Workspace.`,
      )
      expect(result.text).toContain('leave workspace out, or pass share-parent')
    },
  )

  it('offers the app-wide Agent definitions, and a definition that wants a worktree shares the Chat folder only when asked', async () => {
    const agents = path.join(chatHive.host.root, 'home', '.openwaggle', 'agents')
    await fs.mkdir(agents, { recursive: true })
    await fs.writeFile(
      path.join(agents, 'researcher.md'),
      [
        '---',
        'schemaVersion: 1',
        'name: researcher',
        'description: Looks things up and reports sources',
        'workspace: new-worktree',
        '---',
        '',
        'Research the question and cite your sources.',
        '',
      ].join('\n'),
    )
    const chatId = await createChat('Which laptop should I buy')
    const calls =
      Promise.withResolvers<Record<'listed' | 'definitionDefault' | 'shared', HiveToolResult>>()

    await chatHive.asPerson(startPayload(chatId, 'Compare laptops.'), async (turn) => {
      if (turn.sessionId !== chatId) return 'Compared.'
      const listed = await turn.hive({ action: 'agent_definitions_list' })
      const definitionDefault = await turn.hive({
        action: 'spawn',
        objective: 'Compare laptops.',
        agent: 'researcher',
      })
      const shared = await turn.hive({
        action: 'spawn',
        objective: 'Compare laptops.',
        agent: 'researcher',
        workspace: 'share-parent',
      })
      calls.resolve({ listed, definitionDefault, shared })
      return 'Spawned a researcher.'
    })

    const { listed, definitionDefault, shared } = await calls.promise
    expect(listed.text).toContain('researcher')
    expect(definitionDefault.text).toContain(
      'A Chat has no repository, so its Worker cannot use the new-worktree Workspace.',
    )
    const researcher = await sessionDetail(createdSessionId(shared))
    expect(researcher.chatFolderPath).toBe((await sessionDetail(chatId)).chatFolderPath)
  })
})
