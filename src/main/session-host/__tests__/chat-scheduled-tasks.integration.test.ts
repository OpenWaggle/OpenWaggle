import fs from 'node:fs/promises'
import path from 'node:path'
import {
  SCHEDULED_TASKS_CONTRACT_VERSION,
  type ScheduledTasksCommand,
} from '@shared/types/scheduled-task'
import { isChatSession } from '@shared/domain/chat-session'
import { describe, expect, it, vi } from 'vitest'
import {
  createChat,
  eventually,
  type ScriptedAgent,
  sessionDetail,
  setUpChatHiveHost,
} from './chat-hive.test-harness'

/** Heartbeats into a Chat and Launch schedules that start a Chat (ADR 0075, issue #577 slice 8). */

const { state, getPathMock } = vi.hoisted(() => ({
  state: { userDataDir: '' },
  getPathMock: vi.fn(() => ''),
}))

getPathMock.mockImplementation(() => state.userDataDir)

vi.mock('electron', () => ({
  // The Wake check names the app version in its environment.
  app: { getPath: getPathMock, getVersion: () => '0.0.0-test' },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value, 'utf8'),
    decryptString: (value: Buffer) => value.toString('utf8'),
  },
}))

const chatHive = setUpChatHiveHost(state, { scheduler: true })

let requests = 0

/** One `scheduled-tasks-v1` command from the person, as the app's Scheduled panel sends it. */
async function schedules(command: ScheduledTasksCommand, agent: ScriptedAgent) {
  requests += 1
  const result = await chatHive.asPerson(
    {
      contract: 'scheduled-tasks-v1',
      request: {
        contractVersion: SCHEDULED_TASKS_CONTRACT_VERSION,
        requestId: `schedules-${String(requests)}`,
        ...(command.operation === 'create' ? { idempotencyKey: `create-${String(requests)}` } : {}),
        command,
      },
    },
    agent,
  )
  if (result.contract !== 'scheduled-tasks-v1') throw new Error('Unexpected contract.')
  return result.response.outcome
}

async function createdTask(command: ScheduledTasksCommand, agent: ScriptedAgent) {
  const outcome = await schedules(command, agent)
  if (outcome.effect !== 'created') throw new Error(JSON.stringify(outcome))
  return outcome.task
}

async function runsOf(taskId: string, agent: ScriptedAgent) {
  const outcome = await schedules({ operation: 'read', taskId }, agent)
  if (outcome.effect !== 'read') throw new Error(JSON.stringify(outcome))
  return outcome.runs
}

/** Records each Run's Session, prompt and working folder, and ends it at once. */
function recordingAgent() {
  const turns: { sessionId: string; text: string; workingPath: string }[] = []
  const agent: ScriptedAgent = async (turn) => {
    turns.push({
      sessionId: String(turn.sessionId),
      text: turn.intent.text,
      workingPath: turn.workingPath,
    })
    return 'Done.'
  }
  return { turns, agent }
}

/** Fires a task now and waits until that run started its Run and the Run ended. */
async function runNowAndSettle(taskId: string, agent: ScriptedAgent) {
  const before = (await runsOf(taskId, agent)).length
  await schedules({ operation: 'run-now', taskId }, agent)
  // A run still being sent reads as started, with no Session yet.
  const settled = async () => {
    const runs = await runsOf(taskId, agent)
    return runs.length === before + 1 && (runs[0]?.status !== 'started' || runs[0].sessionId)
  }
  await eventually(async () => Boolean(await settled()))
  const [latest] = await runsOf(taskId, agent)
  if (latest?.status !== 'started' || !latest.sessionId) throw new Error(JSON.stringify(latest))
  const sessionId = latest.sessionId
  await eventually(async () => (await latestRunStatus(sessionId)) === 'completed')
  return sessionId
}

/** The Session's latest Run status, as the sidebar lists it. */
async function latestRunStatus(sessionId: string) {
  const { listSessions } = await import('../../store/sessions')
  const sessions = await listSessions()
  return sessions.find((session) => session.id === sessionId)?.latestRun?.status
}

function newChatEachTime(name: string, prompt: string) {
  return {
    operation: 'create',
    input: {
      name,
      prompt,
      enabled: true,
      schedule: { kind: 'daily', at: '08:00' },
      timeZone: 'UTC',
      target: { kind: 'launch', projectPath: null, archiveFinishedSessions: false },
    },
  } satisfies ScheduledTasksCommand
}

describe('Scheduled tasks in a Chat', () => {
  it('wakes a Chat with a Heartbeat, whose Run works in the Chat folder', async () => {
    const chatId = await createChat('Track the parcel from Lisbon')
    const { turns, agent } = recordingAgent()
    const task = await createdTask(
      {
        operation: 'create',
        input: {
          name: 'Parcel check',
          prompt: 'Check where the parcel is now.',
          enabled: true,
          schedule: { kind: 'interval', everyMinutes: 60 },
          timeZone: 'UTC',
          target: { kind: 'heartbeat', sessionId: chatId },
          heartbeat: { stopWhen: 'The parcel was delivered.' },
        },
      },
      agent,
    )
    expect(task).toMatchObject({ kind: 'heartbeat', projectPath: null })

    expect(await schedules({ operation: 'run-now', taskId: task.id }, agent)).toMatchObject({
      effect: 'run-requested',
    })

    await eventually(async () => (await runsOf(task.id, agent))[0]?.status === 'started')
    await eventually(async () => turns.length === 1)
    const chat = await sessionDetail(chatId)
    expect(turns).toEqual([
      {
        sessionId: chatId,
        text: 'Check where the parcel is now.',
        workingPath: chat.chatFolderPath,
      },
    ])
  })

  it("runs a Heartbeat's Wake check in the Chat folder", async () => {
    const chatId = await createChat('Watch the parcel notes')
    const chat = await sessionDetail(chatId)
    await fs.writeFile(path.join(chat.chatFolderPath ?? '', 'parcel.txt'), 'In Madrid.\n')
    const { turns, agent } = recordingAgent()
    const task = await createdTask(
      {
        operation: 'create',
        input: {
          name: 'Parcel notes',
          prompt: 'Read the parcel notes.',
          enabled: true,
          schedule: { kind: 'interval', everyMinutes: 60 },
          timeZone: 'UTC',
          target: { kind: 'heartbeat', sessionId: chatId },
          // Nothing to do only where parcel.txt is: exit 0 and no output.
          heartbeat: {
            stopWhen: 'The parcel arrived.',
            wakeCheck: { command: 'test -f parcel.txt' },
          },
        },
      },
      agent,
    )

    await schedules({ operation: 'run-now', taskId: task.id }, agent)

    await eventually(async () => (await runsOf(task.id, agent)).length === 1)
    expect((await runsOf(task.id, agent))[0]).toMatchObject({
      status: 'skipped',
      reason: 'wake-check-idle',
      wakeCheck: 'idle',
    })
    expect(turns).toEqual([])
  })

  it('starts a new Chat, in a Chat folder of its own, at each run of a Launch schedule with no project', async () => {
    const { turns, agent } = recordingAgent()
    const task = await createdTask(
      newChatEachTime('Morning brief', 'Summarize the news for today.'),
      agent,
    )
    expect(task).toMatchObject({ kind: 'launch', projectPath: null })

    const first = await runNowAndSettle(task.id, agent)
    const second = await runNowAndSettle(task.id, agent)

    expect(first).not.toBe(second)
    const chats = [await sessionDetail(first), await sessionDetail(second)]
    const folders = chats.map((chat) => chat.chatFolderPath ?? '')
    expect(new Set(folders).size).toBe(2)
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC' }).format(new Date())
    for (const chat of chats) {
      expect(isChatSession(chat)).toBe(true)
      expect(chat).toMatchObject({ projectPath: null, title: `Morning brief · ${date}` })
      expect(path.dirname(chat.chatFolderPath ?? '')).toBe(
        path.join(chatHive.host.root, 'home', '.openwaggle', 'chats'),
      )
      expect((await fs.stat(chat.chatFolderPath ?? '')).isDirectory()).toBe(true)
    }
    expect(turns).toEqual(
      chats.map((chat) => ({
        sessionId: chat.id,
        text: 'Summarize the news for today.',
        workingPath: chat.chatFolderPath,
      })),
    )
  })
})
