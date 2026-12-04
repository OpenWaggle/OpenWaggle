import fs from 'node:fs/promises'
import path from 'node:path'
import { isChatSession } from '@shared/domain/chat-session'
import { SessionId } from '@shared/types/brand'
import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import { describe, expect, it, vi } from 'vitest'
import {
  createChat,
  createdSessionId,
  createProjectSession,
  eventually,
  type HiveToolResult,
  run,
  sessionDetail,
  setUpChatHiveHost,
  startPayload,
} from './chat-hive.test-harness'

/** The person moves a Chat to a project (ADR 0075, issue #577 slice 6). */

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

function movePayload(sessionId: string, projectPath: string) {
  return {
    contract: 'local-ui-v1',
    request: {
      requestId: `move-${sessionId}`,
      command: { operation: 'move-to-project', sessionId, projectPath },
    },
  } satisfies LocalSessionCommandPayload
}

/** The person picks a project in the Chat's Move to project dialog. */
async function moveAsPerson(sessionId: string, projectPath: string) {
  const { dispatchLocalSessionCommand } =
    await import('../../application/local-session-command-dispatcher')
  return run(
    dispatchLocalSessionCommand({
      caller: { callerId: 'gui:local-user' },
      payload: movePayload(sessionId, projectPath),
    }),
  )
}

/** A project OpenWaggle knows: it has a Session. */
async function knownProject(name: string) {
  const projectPath = path.join(chatHive.host.root, 'projects', name)
  await fs.mkdir(projectPath, { recursive: true })
  await createProjectSession(projectPath)
  return projectPath
}

/** The status of the Session's latest Run, as the sidebar reads it. */
async function latestRunStatus(sessionId: string) {
  const { listSessionsByIds } = await import('../../store/sessions')
  const [summary] = await listSessionsByIds([SessionId(sessionId)])
  return summary?.latestRun?.status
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

describe('Moving a Chat to a project', () => {
  it('keeps the same Session, which works in the project checkout and still owns its Chat folder', async () => {
    const project = await knownProject('gosafe')
    const chatId = await createChat('Why is gosafe login slow')
    const notes = Promise.withResolvers<string>()
    await chatHive.asPerson(startPayload(chatId, 'Look into it.'), async (turn) => {
      await fs.writeFile(path.join(turn.workingPath, 'notes.md'), 'One query per team.\n')
      notes.resolve(turn.workingPath)
      return 'Wrote notes.md.'
    })
    const chatFolder = await notes.promise
    const before = await sessionDetail(chatId)

    const result = await moveAsPerson(chatId, project)

    expect(result).toMatchObject({
      contract: 'local-ui-v1',
      response: { effect: 'moved-to-project', sessionId: chatId },
    })
    const moved = await sessionDetail(chatId)
    expect(isChatSession(moved)).toBe(false)
    expect(moved).toMatchObject({
      id: chatId,
      title: before.title,
      projectPath: project,
      environmentMode: 'local',
      movedFromChat: { chatFolderPath: chatFolder, projectPath: project },
    })
    expect(moved.chatFolderPath).toBeUndefined()
    expect(await workingPathOfNextRun(chatId, 'Fix it.')).toBe(project)
    // Nothing is copied: the Chat's files stay in its folder.
    expect(await fs.readFile(path.join(chatFolder, 'notes.md'), 'utf8')).toBe(
      'One query per team.\n',
    )
    await expect(fs.access(path.join(project, 'notes.md'))).rejects.toThrow()
  })

  it('refuses a Chat while its Run is active, and moves it once the Run ends', async () => {
    const project = await knownProject('gosafe')
    const chatId = await createChat('Why is gosafe login slow')
    const running = Promise.withResolvers<void>()
    const finish = Promise.withResolvers<void>()
    await chatHive.asPerson(startPayload(chatId, 'Look into it.'), async () => {
      running.resolve()
      await finish.promise
      return 'Done.'
    })
    await running.promise

    await expect(moveAsPerson(chatId, project)).rejects.toMatchObject({
      code: 'session_not_idle',
      message: 'This chat is running. Move it to a project once it has finished.',
    })
    expect(isChatSession(await sessionDetail(chatId))).toBe(true)

    finish.resolve()
    await eventually(async () => (await latestRunStatus(chatId)) === 'completed')
    await moveAsPerson(chatId, project)
    expect(await sessionDetail(chatId)).toMatchObject({ projectPath: project })
  })

  it.each([
    {
      refusal: 'a Session already in a project, so a move is one way',
      target: async (project: string) => createProjectSession(project),
      code: 'session_not_a_chat',
    },
    {
      refusal: "a Chat's Worker, which stays in the Chat folder",
      target: async () => spawnWorkerOf(await createChat('Plan the trip to Lisbon')),
      code: 'chat_worker_not_movable',
    },
  ])('refuses $refusal', async ({ target, code }) => {
    const project = await knownProject('gosafe')
    const sessionId = await target(project)
    const before = await sessionDetail(sessionId)

    await expect(moveAsPerson(sessionId, project)).rejects.toMatchObject({ code })
    const after = await sessionDetail(sessionId)
    expect([after.projectPath, after.chatFolderPath]).toEqual([
      before.projectPath,
      before.chatFolderPath,
    ])
  })

  it('refuses a project OpenWaggle does not know', async () => {
    const unknown = path.join(chatHive.host.root, 'projects', 'downloads')
    await fs.mkdir(unknown, { recursive: true })
    const chatId = await createChat('Why is gosafe login slow')

    await expect(moveAsPerson(chatId, unknown)).rejects.toMatchObject({
      code: 'project_not_found',
    })
    expect(isChatSession(await sessionDetail(chatId))).toBe(true)
  })

  it('refuses any caller but the person in the desktop app', async () => {
    const project = await knownProject('gosafe')
    const chatId = await createChat('Why is gosafe login slow')
    const { dispatchLocalSessionCommand } =
      await import('../../application/local-session-command-dispatcher')

    await expect(
      run(
        dispatchLocalSessionCommand({
          caller: { callerId: `session-agent:${chatId}:run-1` },
          payload: movePayload(chatId, project),
        }),
      ),
    ).rejects.toThrow('Local UI commands requires the GUI Local-user identity.')
    expect(isChatSession(await sessionDetail(chatId))).toBe(true)
  })
})

/** The Chat's agent spawns a Worker, which shares its Chat folder. */
async function spawnWorkerOf(chatId: string) {
  const spawned = Promise.withResolvers<HiveToolResult>()
  await chatHive.asPerson(startPayload(chatId, 'Find flights.'), async (turn) => {
    if (turn.sessionId === chatId && !turn.intent.hiveWake) {
      spawned.resolve(await turn.hive({ action: 'spawn', objective: 'Find flights.' }))
    }
    return 'Done.'
  })
  return createdSessionId(await spawned.promise)
}
