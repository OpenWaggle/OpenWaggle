import fs from 'node:fs/promises'
import path from 'node:path'
import { isChatSession } from '@shared/domain/chat-session'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import {
  createChat,
  createProjectSession,
  eventually,
  runSql,
  sessionDetail,
  setUpChatHiveHost,
} from './chat-hive.test-harness'
import { chatScheduledTasks } from './chat-scheduled-tasks.test-support'

/**
 * Heartbeats into a Chat and Launch schedules that start a Chat, set up by the person (ADR 0076,
 * issue #577 slice 8).
 */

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

const { schedules, runsOf, createdTask, recordingAgent, runNowAndSettle, newChatEachTime } =
  chatScheduledTasks(chatHive)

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

  it('archives a finished Chat its Launch schedule started, and leaves its Chat folder on disk', async () => {
    const { agent } = recordingAgent()
    const task = await createdTask(
      newChatEachTime('Evening digest', 'Digest the day.', true),
      agent,
    )

    const chatId = await runNowAndSettle(task.id, agent)
    // A saved change wakes the scheduler, whose sweep archives finished launches.
    await schedules(
      { operation: 'update', taskId: task.id, patch: { name: 'Evening digest' } },
      agent,
    )

    await eventually(async () => (await sessionDetail(chatId)).archived === true)
    const chat = await sessionDetail(chatId)
    expect((await fs.stat(chat.chatFolderPath ?? '')).isDirectory()).toBe(true)
  })

  it('keeps firing a Heartbeat into a Chat after the Chat moves to a project', async () => {
    const project = path.join(chatHive.host.root, 'garden')
    await fs.mkdir(project, { recursive: true })
    const projectSession = await createProjectSession(project)
    const chatId = await createChat('Plan the garden beds')
    const { turns, agent } = recordingAgent()
    const task = await createdTask(
      {
        operation: 'create',
        input: {
          name: 'Water check',
          prompt: 'Check whether the beds need water.',
          enabled: true,
          schedule: { kind: 'interval', everyMinutes: 60 },
          timeZone: 'UTC',
          target: { kind: 'heartbeat', sessionId: chatId },
          heartbeat: { stopWhen: 'Autumn came.' },
        },
      },
      agent,
    )
    await moveToProject(chatId, projectSession, project)

    await runNowAndSettle(task.id, agent)
    expect(
      await schedules(
        { operation: 'update', taskId: task.id, patch: { prompt: 'Check the soil.' } },
        agent,
      ),
    ).toMatchObject({ effect: 'updated' })
    await runNowAndSettle(task.id, agent)

    expect(turns).toEqual([
      { sessionId: chatId, text: 'Check whether the beds need water.', workingPath: project },
      { sessionId: chatId, text: 'Check the soil.', workingPath: project },
    ])
    // It is listed by the project it was created in: none, with the Chats' tasks.
    const listed = await schedules({ operation: 'list', sessionId: chatId }, agent)
    expect(listed).toMatchObject({ effect: 'listed', tasks: [{ id: task.id, projectPath: null }] })
  })
})

/**
 * Moves a Chat to a project the way Move to project does (issue #577 slice 6): the same Session,
 * bound to the project's local Workspace. Its Chat folder ownership stays.
 */
async function moveToProject(chatId: string, projectSession: string, project: string) {
  await runSql((sql) =>
    sql`
      UPDATE session_workspace_bindings SET workspace_id = (
        SELECT workspace_id FROM session_workspace_bindings WHERE session_id = ${projectSession}
      ) WHERE session_id = ${chatId}
    `.pipe(Effect.andThen(sql`UPDATE sessions SET project_path = ${project} WHERE id = ${chatId}`)),
  )
  expect(isChatSession(await sessionDetail(chatId))).toBe(false)
}
