import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSession, getSessionDetail } from '../session-details'
import { listSessionCatalogPage } from '../sessions/session-catalog'
import { listSessions } from '../sessions/session-list'
import { runStoreEffect } from '../store-runtime'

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

const CHAT_FOLDER = '/home/.openwaggle/chats/2026-11-12-split-the-rent-chat0001'

beforeEach(async () => {
  state.userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-session-chat-folder-'))
  const { resetAppRuntimeForTests } = await import('../../runtime')
  await resetAppRuntimeForTests()
})

afterEach(async () => {
  const tmpDir = state.userDataDir
  const { resetAppRuntimeForTests } = await import('../../runtime')
  await resetAppRuntimeForTests()
  await fs.rm(tmpDir, { recursive: true, force: true })
})

/** A Chat as the lifecycle leaves it: no project, bound to the Chat folder it owns. */
async function createChat() {
  const chat = await createSession({ projectPath: '/placeholder', piSessionId: 'pi-chat' })
  await runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`UPDATE sessions SET project_path = NULL WHERE id = ${chat.id}`
      yield* sql`
        INSERT INTO workspace_resources (
          id, project_path, kind, working_path, lifecycle_state, created_at, updated_at
        ) VALUES (${'workspace-chat'}, ${null}, ${'chat-folder'}, ${CHAT_FOLDER}, ${'ready'}, 1, 1)
      `
      yield* sql`
        INSERT INTO session_workspace_bindings (session_id, workspace_id, bound_at)
        VALUES (${chat.id}, ${'workspace-chat'}, 1)
      `
      yield* sql`
        INSERT INTO session_chat_folders (session_id, workspace_id, created_at)
        VALUES (${chat.id}, ${'workspace-chat'}, 1)
      `
    }),
  )
  return chat.id
}

describe('a Chat in the Session store', () => {
  it('names its Chat folder in every summary and in its detail', async () => {
    const chatId = await createChat()
    const project = await createSession({ projectPath: '/repo/app', piSessionId: 'pi-project' })

    const listed = await listSessions()
    const page = await listSessionCatalogPage(false, 10)
    const detail = await getSessionDetail(chatId)
    const projectDetail = await getSessionDetail(project.id)

    const chatFolderPaths = (sessions: readonly { id: unknown; chatFolderPath?: string }[]) =>
      Object.fromEntries(sessions.map((session) => [session.id, session.chatFolderPath]))
    expect(chatFolderPaths(listed)).toEqual({ [chatId]: CHAT_FOLDER, [project.id]: undefined })
    expect(chatFolderPaths(page.sessions)).toEqual({
      [chatId]: CHAT_FOLDER,
      [project.id]: undefined,
    })
    expect(detail).toMatchObject({ projectPath: null, chatFolderPath: CHAT_FOLDER })
    expect(projectDetail?.chatFolderPath).toBeUndefined()
  })
})
