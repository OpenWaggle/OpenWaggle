import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { isChatSession } from '@shared/domain/chat-session'
import { SESSION_CONTROL_CONTRACT_VERSION } from '@shared/types/session-control'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import {
  createChat,
  createProjectSession,
  eventually,
  run,
  runSql,
  sessionDetail,
  setUpChatHiveHost,
  startPayload,
} from './chat-hive.test-harness'
import {
  chatMoveAgents,
  latestRunStatus,
  moveAsPerson,
  movePayload,
} from './chat-move.test-support'

/** The person moves a Chat to a project (ADR 0076, issue #577 slice 6). */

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

const execFileAsync = promisify(execFile)
const chatHive = setUpChatHiveHost(state)
const { knownProject, workingPathOfNextRun, spawnWorkerOf } = chatMoveAgents(chatHive)

async function initializeGitRepository(directory: string) {
  const git = (args: readonly string[]) =>
    execFileAsync(
      'git',
      ['-c', 'user.name=Tests', '-c', 'user.email=tests@openwaggle.ai', ...args],
      {
        cwd: directory,
      },
    )
  await git(['init', '-b', 'main'])
  await fs.writeFile(path.join(directory, 'README.md'), 'gosafe\n')
  await git(['add', 'README.md'])
  await git(['commit', '-m', 'chore: baseline'])
}

/** Session nodes up to `createdOrder`, a user message then the agent's answer and so on. */
function recordTranscriptNodes(sessionId: string, createdOrder: number) {
  return runSql((sql) =>
    Effect.forEach(
      Array.from({ length: createdOrder }, (_, index) => index + 1),
      (order) =>
        sql`
        INSERT INTO session_nodes (
          id, session_id, parent_id, pi_entry_type, kind, role, timestamp_ms, content_json,
          metadata_json, branch_hint_id, path_depth, created_order
        ) VALUES (
          ${`${sessionId}-node-${String(order)}`}, ${sessionId},
          ${order === 1 ? null : `${sessionId}-node-${String(order - 1)}`}, ${'message'},
          ${order % 2 === 1 ? 'user_message' : 'assistant_message'},
          ${order % 2 === 1 ? 'user' : 'assistant'}, ${order},
          ${JSON.stringify({ parts: [{ type: 'text', text: `Message ${String(order)}` }] })}, ${'{}'},
          ${null}, ${order - 1}, ${order}
        )
      `,
    ),
  )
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
    // The agent has answered; a Chat moves once the Run it answered in has ended.
    await eventually(
      async () => (await latestRunStatus(chatId)) === 'completed',
      "the Chat's Run to complete",
    )
    // The transcript so far, as Pi's projection would record it; a scripted agent writes none.
    await recordTranscriptNodes(chatId, 2)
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
    // The move, and where it happened in the transcript, outlive a Session Host restart.
    const { resetAppRuntimeForTests } = await import('../../runtime')
    await resetAppRuntimeForTests()
    expect((await sessionDetail(chatId)).movedFromChat).toEqual(moved.movedFromChat)
    expect(moved.movedFromChat?.afterNodeCreatedOrder).toBe(2)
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

  it('can then hand off to a new worktree of the project, as a Session in it can', async () => {
    const project = await knownProject('gosafe')
    await initializeGitRepository(project)
    const chatId = await createChat('Why is gosafe login slow')
    await moveAsPerson(chatId, project)
    const { dispatchLocalSessionCommand } =
      await import('../../application/local-session-command-dispatcher')

    const handedOff = await run(
      dispatchLocalSessionCommand({
        caller: { callerId: 'gui:local-user' },
        payload: {
          contract: 'session-control-v2',
          request: {
            contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
            requestId: `handoff-${chatId}`,
            idempotencyKey: `handoff-${chatId}`,
            command: {
              operation: 'handoff',
              sessionId: chatId,
              workspace: { mode: 'new-worktree' },
            },
          },
        },
      }),
    )

    expect(handedOff).toMatchObject({
      response: { outcome: { effect: 'session-handed-off' } },
    })
    expect(await sessionDetail(chatId)).toMatchObject({
      projectPath: project,
      environmentMode: 'worktree',
    })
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
