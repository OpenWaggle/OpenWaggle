import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createdSessionId, type HiveToolResult } from './chat-hive-tool-results'
import {
  createChat,
  createProjectSession,
  isWorkerOf,
  sessionDetail,
  setUpChatHiveHost,
  startPayload,
} from './chat-hive.test-harness'

/**
 * What a Chat's agent and its Workers reach with the Hive tool (ADR 0076, issue #577 slice 7): its
 * own Hive as a project Queen does, the user's projects by name (ADR 0042), and nothing else.
 */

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

describe("A Chat's Hive reach", () => {
  // The steer is covered as far as the Host admitting it for the Worker's running Run: the harness
  // runs a scripted agent in place of Pi, so there is no live Pi Run for the steer to reach.
  it('lists, reads, waits on, reports to and follows up its Workers from a Chat, and has a steer admitted', async () => {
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
    // Admitted: the Host checked the Chat's reach and the Run, then found no Pi Run to hand it to.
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

    await chatHive.asPerson(startPayload(chatId, 'Find flights.'), async (turn) => {
      if (turn.sessionId === chatId && !turn.intent.hiveWake) {
        await turn.hive({ action: 'spawn', objective: 'Find flights.' })
        return 'Spawned.'
      }
      if (!(await isWorkerOf(turn.sessionId, chatId))) return 'Done.'
      chatWorker.resolve({
        id: turn.sessionId,
        reads: [
          await turn.hive({ action: 'read', sessionId: projectSession }),
          await turn.hive({ action: 'list', catalogScope: 'all' }),
        ],
      })
      return 'Read.'
    })
    const { id: chatWorkerId, reads: chatWorkerReads } = await chatWorker.promise
    await chatHive.asPerson(startPayload(projectSession, 'Fix the footer.'), async (turn) => {
      if (turn.sessionId === projectSession && !turn.intent.hiveWake) {
        await turn.hive({ action: 'spawn', objective: 'Fix the footer.' })
        return 'Spawned.'
      }
      if (!(await isWorkerOf(turn.sessionId, projectSession))) return 'Done.'
      projectWorkerReads.resolve([
        await turn.hive({ action: 'read', sessionId: chatWorkerId }),
        await turn.hive({ action: 'read', sessionId: chatId }),
        await turn.hive({ action: 'follow_up', sessionId: chatWorkerId, text: 'Stop.' }),
      ])
      return 'Read.'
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
})
