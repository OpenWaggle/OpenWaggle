import fs from 'node:fs/promises'
import path from 'node:path'
import { isChatSession } from '@shared/domain/chat-session'
import { describe, expect, it, vi } from 'vitest'
import type { HiveToolResult } from './chat-hive-tool-results'
import {
  createChat,
  createProjectSession,
  sessionDetail,
  setUpChatHiveHost,
  startPayload,
} from './chat-hive.test-harness'
import { chatScheduledTasks, dailyFarFromNow } from './chat-scheduled-tasks.test-support'

/** A Chat's agent schedules work with the Hive tool (ADR 0076, issue #577 slice 8). */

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

const { schedules, recordingAgent, runNowAndSettle } = chatScheduledTasks(chatHive)

describe("Scheduled tasks a Chat's agent sets up", () => {
  it("lets the Chat's agent schedule a Heartbeat into this Chat and a new chat each time with the Hive tool", async () => {
    const chatId = await createChat('Plan my mornings')
    const created = Promise.withResolvers<Record<'heartbeat' | 'launch', HiveToolResult>>()
    await chatHive.asPerson(startPayload(chatId, 'Set up my mornings.'), async (turn) => {
      if (turn.sessionId !== chatId) return 'Done.'
      const heartbeat = await turn.hive({
        action: 'schedule_create',
        scheduleKind: 'heartbeat',
        name: 'Check the parcel',
        prompt: 'Check where the parcel is.',
        schedule: { kind: 'interval', everyMinutes: 60 },
        stopWhen: 'The parcel was delivered.',
      })
      const launch = await turn.hive({
        action: 'schedule_create',
        scheduleKind: 'launch',
        name: 'Morning brief',
        prompt: 'Summarize the news for today.',
        schedule: dailyFarFromNow(),
        timeZone: 'UTC',
      })
      created.resolve({ heartbeat, launch })
      return 'Scheduled.'
    })
    const { heartbeat, launch } = await created.promise
    expect(heartbeat.isError).toBe(false)
    expect(launch.isError).toBe(false)

    const { turns, agent } = recordingAgent()
    const listed = await schedules({ operation: 'list' }, agent)
    if (listed.effect !== 'listed') throw new Error(JSON.stringify(listed))
    const byName = new Map(listed.tasks.map((task) => [task.name, task]))
    expect(byName.get('Check the parcel')).toMatchObject({
      kind: 'heartbeat',
      projectPath: null,
      target: { kind: 'heartbeat', sessionId: chatId },
      creator: { kind: 'session-agent' },
    })
    const brief = byName.get('Morning brief')
    expect(brief).toMatchObject({
      kind: 'launch',
      projectPath: null,
      target: { kind: 'launch', projectPath: null },
      creator: { kind: 'session-agent' },
    })
    expect(brief?.target).not.toHaveProperty('workspace')

    const started = await runNowAndSettle(brief?.id ?? '', agent)
    const newChat = await sessionDetail(started)
    expect(isChatSession(newChat)).toBe(true)
    expect(newChat.chatFolderPath).not.toBe((await sessionDetail(chatId)).chatFolderPath)
    expect(turns).toEqual([
      {
        sessionId: started,
        text: 'Summarize the news for today.',
        workingPath: newChat.chatFolderPath,
      },
    ])
  })

  it('refuses a new chat each time the fields that need a project, and still schedules a launch in a named project', async () => {
    const home = path.join(chatHive.host.root, 'home')
    await fs.mkdir(path.join(home, '.openwaggle', 'agents'), { recursive: true })
    await fs.writeFile(
      path.join(home, '.openwaggle', 'agents', 'briefer.md'),
      agentDefinition('briefer', 'Writes short briefs'),
    )
    const project = path.join(chatHive.host.root, 'garden')
    await fs.mkdir(project, { recursive: true })
    await createProjectSession(project)
    const chatId = await createChat('Plan my garden')
    const chat = await sessionDetail(chatId)
    await fs.mkdir(path.join(chat.chatFolderPath ?? '', '.openwaggle', 'agents'), {
      recursive: true,
    })
    await fs.writeFile(
      path.join(chat.chatFolderPath ?? '', '.openwaggle', 'agents', 'gardener.md'),
      agentDefinition('gardener', 'Knows this garden'),
    )
    const launch = {
      action: 'schedule_create',
      scheduleKind: 'launch',
      prompt: 'Plan the week.',
      schedule: dailyFarFromNow(),
      timeZone: 'UTC',
    }
    const calls =
      Promise.withResolvers<
        Record<
          'workspace' | 'projectAgent' | 'appWideAgent' | 'inProject' | 'ownFolder',
          HiveToolResult
        >
      >()
    await chatHive.asPerson(startPayload(chatId, 'Schedule my garden.'), async (turn) => {
      if (turn.sessionId !== chatId) return 'Done.'
      calls.resolve({
        workspace: await turn.hive({ ...launch, name: 'Worktree brief', workspace: 'local' }),
        projectAgent: await turn.hive({ ...launch, name: 'Gardener brief', agent: 'gardener' }),
        appWideAgent: await turn.hive({ ...launch, name: 'App-wide brief', agent: 'briefer' }),
        inProject: await turn.hive({
          ...launch,
          name: 'Garden weekly',
          projectPath: project,
          workspace: 'local',
        }),
        ownFolder: await turn.hive({
          ...launch,
          name: 'Own folder',
          projectPath: turn.workingPath,
        }),
      })
      return 'Scheduled.'
    })

    const { workspace, projectAgent, appWideAgent, inProject, ownFolder } = await calls.promise
    expect(workspace.isError).toBe(true)
    expect(workspace.text).toContain(
      'A new chat each run works in a Chat folder of its own, so it has no workspace.',
    )
    expect(workspace.text).toContain('Leave workspace out, or name projectPath')
    expect(JSON.parse(projectAgent.text)).toMatchObject({
      effect: 'rejected',
      code: 'invalid_target',
      message: expect.stringContaining(
        'A new chat each run can use only an app-wide Agent definition, and "gardener" is not one.',
      ),
    })
    expect(ownFolder.isError).toBe(true)
    expect(ownFolder.text).toContain(
      "projectPath names this Chat's own folder, which is no project. Leave projectPath out to start a new chat each run",
    )
    expect(appWideAgent.isError).toBe(false)
    expect(inProject.isError).toBe(false)

    const listed = await schedules({ operation: 'list' }, async () => 'Done.')
    if (listed.effect !== 'listed') throw new Error(JSON.stringify(listed))
    expect(listed.tasks.map((task) => [task.name, task.projectPath])).toEqual([
      ['App-wide brief', null],
      ['Garden weekly', project],
    ])
  })
})

function agentDefinition(name: string, description: string) {
  return [
    '---',
    'schemaVersion: 1',
    `name: ${name}`,
    `description: ${description}`,
    '---',
    '',
    'Be brief.',
    '',
  ].join('\n')
}
