import * as SqlClient from 'effect/sql/SqlClient'
import {
  SCHEDULED_TASKS_CONTRACT_VERSION,
  type ScheduledTasksCommand,
} from '@shared/types/scheduled-task'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import { authorizeSessionTarget } from '../../domain/session-control/session-capability-authorization'
import {
  createChat,
  eventually,
  isWorkerOf,
  run,
  runSql,
  sessionDetail,
  setUpChatHiveHost,
} from './chat-hive.test-harness'
import {
  chatMoveAgents,
  latestRunStatus,
  moveAsPerson,
  moveWhenIdle,
} from './chat-move.test-support'

/** A moved Chat's Hive, authority and Heartbeats (ADR 0076, issue #577 slice 6). */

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
const { knownProject, workingPathOfNextRun, spawnWorkerOf } = chatMoveAgents(chatHive)

async function scheduledTasks(command: ScheduledTasksCommand) {
  const { dispatchLocalSessionCommand } =
    await import('../../application/local-session-command-dispatcher')
  const result = await run(
    dispatchLocalSessionCommand({
      caller: { callerId: 'gui:local-user' },
      payload: {
        contract: 'scheduled-tasks-v1',
        request: {
          contractVersion: SCHEDULED_TASKS_CONTRACT_VERSION,
          requestId: `tasks-${command.operation}`,
          command,
        },
      },
    }),
  )
  if (result.contract !== 'scheduled-tasks-v1') throw new Error('Unexpected contract.')
  return result.response.outcome
}

async function createHeartbeat(sessionId: string) {
  const outcome = await scheduledTasks({
    operation: 'create',
    input: {
      name: 'Watch the login fix',
      prompt: 'Check whether login is fast again.',
      enabled: true,
      schedule: { kind: 'interval', everyMinutes: 30 },
      timeZone: 'UTC',
      target: { kind: 'heartbeat', sessionId },
      heartbeat: { stopWhen: 'Login takes under a second.' },
    },
  })
  if (outcome.effect !== 'created') throw new Error(JSON.stringify(outcome))
  return outcome.task
}

/** The Host fires the task on schedule, and resolves with the folder the Heartbeat Run worked in. */
async function fireOnSchedule(taskId: string, sessionId: string) {
  const now = Date.now()
  await runSql(
    (sql) => sql`UPDATE scheduled_tasks SET next_run_at = ${now - 1000},
      next_nominal_at = ${now - 1000}, anchor_at = ${now - 1000} WHERE id = ${taskId}`,
  )
  const { fireScheduledTask } = await import('../scheduled-task-firing')
  const { ScheduledTaskRepository } = await import('../../ports/scheduled-task-repository')
  const worked = Promise.withResolvers<string>()
  const fired = await chatHive.asHost(
    Effect.gen(function* () {
      const record = yield* Effect.flatMap(ScheduledTaskRepository, (tasks) => tasks.get(taskId))
      if (!record) throw new Error('No such task.')
      const sql = yield* SqlClient.SqlClient
      return yield* fireScheduledTask(sql, { record, trigger: 'schedule', now })
    }),
    async (turn) => {
      if (turn.sessionId === sessionId) worked.resolve(turn.workingPath)
      return 'Still slow.'
    },
  )
  return { fired, workingPath: await worked.promise }
}

async function authorizationTarget(sessionId: string) {
  const { SessionAuthorizationTargetRepository } =
    await import('../../ports/session-authorization-target-repository')
  return run(
    Effect.flatMap(SessionAuthorizationTargetRepository, (targets) => targets.resolve(sessionId)),
  )
}

function scopeReaches(
  scope: Record<string, readonly string[]>,
  target: Parameters<typeof authorizeSessionTarget>[1],
) {
  const authority = {
    profileId: 'cli',
    profileName: 'cli',
    capabilities: [],
    scope,
    authorizationCeiling: 'ask-for-approval' as const,
  }
  return authorizeSessionTarget(authority, target).authorized
}

describe("A moved Chat's Hive", () => {
  it('leaves its Workers in the Chat folder and its Hive, and a later Worker works in the project', async () => {
    const project = await knownProject('gosafe')
    const chatId = await createChat('Plan the trip to Lisbon')
    const earlierWorker = await spawnWorkerOf(chatId)
    const chatFolder = (await sessionDetail(chatId)).chatFolderPath

    await moveWhenIdle(chatId, project)

    expect(await sessionDetail(earlierWorker)).toMatchObject({
      projectPath: null,
      chatFolderPath: chatFolder,
    })
    expect(await isWorkerOf(earlierWorker, chatId)).toBe(true)
    const laterWorker = await spawnWorkerOf(chatId, 'Find hotels.')
    expect(await isWorkerOf(laterWorker, chatId)).toBe(true)
    expect(await sessionDetail(laterWorker)).toMatchObject({ projectPath: project })
    // The Worker's first Run, on its objective, ends before the person sends it a message.
    await eventually(
      async () => (await latestRunStatus(laterWorker)) === 'completed',
      "the later Worker's first Run to complete",
    )
    expect(await workingPathOfNextRun(laterWorker, 'Book it.')).toBe(project)
  })

  it("reaches the moved Session by its project's scope, and its earlier Workers only through its Hive", async () => {
    const project = await knownProject('gosafe')
    const chatId = await createChat('Plan the trip to Lisbon')
    const earlierWorker = await spawnWorkerOf(chatId)
    await moveWhenIdle(chatId, project)

    const queen = await authorizationTarget(chatId)
    const worker = await authorizationTarget(earlierWorker)

    expect(queen).toMatchObject({ projectPath: project, workingPath: project })
    expect(scopeReaches({ projectPaths: [project] }, queen)).toBe(true)
    expect(scopeReaches({ projectPaths: [project] }, worker)).toBe(false)
    expect(scopeReaches({ hiveRootSessionIds: [chatId] }, worker)).toBe(true)
  })
})

describe("A moved Chat's Heartbeat", () => {
  it('moves to the project with its Session and keeps firing, now in the project folder', async () => {
    const project = await knownProject('gosafe')
    const chatId = await createChat('Why is gosafe login slow')
    const task = await createHeartbeat(chatId)
    expect(task.projectPath).toBeNull()

    await moveAsPerson(chatId, project)

    const read = await scheduledTasks({ operation: 'read', taskId: task.id })
    expect(read).toMatchObject({ effect: 'read', task: { projectPath: project, enabled: true } })
    const { fired, workingPath } = await fireOnSchedule(task.id, chatId)
    expect(fired).toBe('recorded')
    expect(workingPath).toBe(project)
  })
})
