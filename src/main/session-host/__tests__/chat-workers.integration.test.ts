import fs from 'node:fs/promises'
import path from 'node:path'
import { isChatSession } from '@shared/domain/chat-session'
import { describe, expect, it, vi } from 'vitest'
import {
  createChat,
  createdSessionId,
  eventually,
  type HiveToolResult,
  runSql,
  sessionDetail,
  setUpChatHiveHost,
  spawnedDelegationId,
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

/** The person's Session in a project, which makes the project one OpenWaggle knows. */
async function createProjectSession(projectPath: string) {
  const { dispatchLocalSessionCommand } =
    await import('../../application/local-session-command-dispatcher')
  const { run } = await import('./chat-hive.test-harness')
  const result = await run(
    dispatchLocalSessionCommand({
      caller: { callerId: 'gui:local-user' },
      payload: {
        contract: 'session-lifecycle-v2',
        request: {
          contractVersion: 2,
          requestId: 'create-project-session',
          idempotencyKey: 'create-project-session',
          command: { operation: 'create', projectPath, workspace: { mode: 'local' } },
        },
      },
    }),
  )
  if (
    result.contract !== 'session-lifecycle-v2' ||
    result.response.outcome.effect !== 'created-root'
  ) {
    throw new Error(`The project Session was not created: ${JSON.stringify(result)}`)
  }
  return result.response.outcome.sessionId
}

/** Which Sessions own a Chat folder; no Session interface shows ownership yet (slice 4 reads it). */
function chatFolderOwners() {
  return runSql(
    (sql) => sql<{ readonly session_id: string }>`SELECT session_id FROM session_chat_folders`,
  ).then((rows) => rows.map((row) => row.session_id))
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

  it("delivers a Worker's result to the Chat, which accepts it, and cleanup leaves the Chat folder", async () => {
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
  })

  it('lists, reads, waits on, reports to, follows up and steers its Workers from a Chat', async () => {
    const chatId = await createChat('Plan the trip to Lisbon')
    const steerable = Promise.withResolvers<void>()
    const steered = Promise.withResolvers<void>()
    type Coordination = 'spawned' | 'status' | 'steer' | 'waited' | 'listed' | 'read' | 'report'
    const calls = Promise.withResolvers<Record<Coordination | 'followUp', HiveToolResult>>()

    await chatHive.asPerson(startPayload(chatId, 'Find flights.'), async (turn) => {
      if (turn.sessionId !== chatId) {
        if (turn.intent.text === 'And hotels?') return 'Hotels.'
        steerable.resolve()
        await steered.promise
        return 'Three flights.'
      }
      const spawned = await turn.hive({ action: 'spawn', objective: 'Find flights.' })
      const sessionId = createdSessionId(spawned)
      await steerable.promise
      const status = await turn.hive({ action: 'status', sessionId })
      const expectedRunId = /"activeRunId":"([^"]+)"/.exec(status.text)?.[1]
      const steer = await turn.hive({
        action: 'steer',
        sessionId,
        expectedRunId,
        text: 'Only direct flights.',
      })
      steered.resolve()
      const waited = await turn.hive({
        action: 'wait',
        sessionIds: [sessionId],
        condition: 'idle',
        timeoutMs: 10_000,
      })
      const listed = await turn.hive({ action: 'list' })
      const read = await turn.hive({ action: 'read', sessionId })
      const report = await turn.hive({
        action: 'report',
        target: { type: 'session', sessionId },
        text: 'Budget is 300 euros.',
      })
      const followUp = await turn.hive({ action: 'follow_up', sessionId, text: 'And hotels?' })
      calls.resolve({ spawned, status, steer, waited, listed, read, report, followUp })
      return 'Coordinated.'
    })

    const results = await calls.promise
    const workerId = createdSessionId(results.spawned)
    for (const [action, result] of Object.entries(results)) {
      expect({ action, isError: result.isError, text: result.text }).toMatchObject({
        action,
        isError: false,
      })
    }
    expect(results.listed.text).toContain(chatId)
    expect(results.listed.text).toContain(workerId)
    expect(results.followUp.text).toContain('"effect":"started-run"')
    // The Host admitted the steer; a scripted agent has no live Pi Run to hand it to.
    expect(results.steer.text).toContain('"code":"run_not_live"')
  })

  it('starts and messages Sessions in a project the Chat names, as a root Session can (ADR 0042)', async () => {
    const project = path.join(chatHive.host.root, 'projects', 'site')
    await fs.mkdir(project, { recursive: true })
    const projectSession = await createProjectSession(project)
    const chatId = await createChat('Ask the site agent about the footer')
    const calls = Promise.withResolvers<Record<'launched' | 'followUp', HiveToolResult>>()

    await chatHive.asPerson(startPayload(chatId, 'Ask the site.'), async (turn) => {
      if (turn.sessionId !== chatId) return 'Footer fixed.'
      const launched = await turn.hive({
        action: 'launch',
        projectPath: project,
        objective: 'Fix the footer.',
      })
      const followUp = await turn.hive({
        action: 'follow_up',
        sessionId: projectSession,
        text: 'Is the footer done?',
      })
      calls.resolve({ launched, followUp })
      return 'Asked.'
    })

    const { launched, followUp } = await calls.promise
    expect(followUp.isError).toBe(false)
    const launchedSession = await sessionDetail(createdSessionId(launched))
    expect(launchedSession.projectPath).toBe(project)
    expect(launchedSession.chatFolderPath).toBeUndefined()
  })

  it("keeps a Chat's Hive out of another Hive's reach, and its Workers inside their own", async () => {
    const project = path.join(chatHive.host.root, 'projects', 'site')
    await fs.mkdir(project, { recursive: true })
    const projectSession = await createProjectSession(project)
    const chatId = await createChat('Plan the trip to Lisbon')
    const chatWorker = Promise.withResolvers<{ id: string; reads: HiveToolResult[] }>()
    const projectWorkerReads = Promise.withResolvers<HiveToolResult[]>()
    const workerOf = async (sessionId: string, parentId: string) =>
      (
        await runSql(
          (sql) => sql`
            SELECT 1 FROM session_spawn_lineage
            WHERE child_session_id = ${sessionId} AND parent_session_id = ${parentId}
          `,
        )
      ).length === 1

    await chatHive.asPerson(startPayload(chatId, 'Find flights.'), async (turn) => {
      if (turn.sessionId === chatId && !turn.intent.hiveWake) {
        await turn.hive({ action: 'spawn', objective: 'Find flights.' })
      } else if (await workerOf(turn.sessionId, chatId)) {
        chatWorker.resolve({
          id: turn.sessionId,
          reads: [
            await turn.hive({ action: 'read', sessionId: projectSession }),
            await turn.hive({ action: 'list', catalogScope: 'all' }),
          ],
        })
      }
      return 'Done.'
    })
    const { id: chatWorkerId, reads: chatWorkerReads } = await chatWorker.promise
    await chatHive.asPerson(startPayload(projectSession, 'Fix the footer.'), async (turn) => {
      if (turn.sessionId === projectSession && !turn.intent.hiveWake) {
        await turn.hive({ action: 'spawn', objective: 'Fix the footer.' })
      } else if (await workerOf(turn.sessionId, projectSession)) {
        projectWorkerReads.resolve([
          await turn.hive({ action: 'read', sessionId: chatWorkerId }),
          await turn.hive({ action: 'read', sessionId: chatId }),
          await turn.hive({ action: 'follow_up', sessionId: chatWorkerId, text: 'Stop.' }),
        ])
      }
      return 'Done.'
    })

    for (const refused of [...(await projectWorkerReads.promise), chatWorkerReads[0]]) {
      expect(refused).toMatchObject({ isError: true })
      expect(refused?.text).toContain('target_scope_denied')
    }
    // A Chat's Worker sees its own Hive, not the Sessions of any project.
    expect(chatWorkerReads[1]?.text).toContain(chatWorkerId)
    expect(chatWorkerReads[1]?.text).not.toContain(projectSession)
  })

  it.each([
    { action: 'launch', objective: 'Fix the footer.' },
    { action: 'create', title: 'Footer' },
  ])('refuses a $action that leaves the project out, and says to name one', async (call) => {
    const chatId = await createChat('Fix the footer')
    const refused = Promise.withResolvers<HiveToolResult>()

    await chatHive.asPerson(startPayload(chatId, 'Fix it.'), async (turn) => {
      refused.resolve(await turn.hive(call))
      return 'Could not start it.'
    })

    const result = await refused.promise
    expect(result.isError).toBe(true)
    expect(result.text).toBe(
      `Session command refused: this Session is a Chat, and a Chat belongs to no project. Name the project to ${call.action} the Session in with projectPath, its absolute path; list with catalogScope all shows the projects.`,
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
