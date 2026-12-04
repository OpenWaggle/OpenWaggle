import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import { SESSION_LIFECYCLE_CONTRACT_VERSION } from '@shared/types/session-lifecycle'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SessionLifecycleRepository } from '../../ports/session-lifecycle-repository'
import { makeSessionLifecycleTestLayer } from './sqlite-session-lifecycle-test-support'

let temporaryRoot = ''

const CHAT_FOLDER = '/home/.openwaggle/chats/2026-11-12-split-the-rent-chat0001'

function chatLifecycleInput(firstMessage = 'Split the rent') {
  return {
    callerId: 'local-user',
    request: {
      contractVersion: SESSION_LIFECYCLE_CONTRACT_VERSION,
      requestId: 'request-chat',
      idempotencyKey: 'idempotency-chat',
      command: { operation: 'create' as const, chat: { firstMessage } },
    },
    session: {
      sessionId: 'session-chat',
      piSessionId: 'pi-chat',
      piSessionFile: '/sessions/chat.jsonl',
    },
    workspacePlan: {
      mode: 'provisioned' as const,
      workspace: {
        id: 'workspace-chat',
        projectPath: null,
        kind: 'chat-folder' as const,
        workingPath: CHAT_FOLDER,
        lifecycleState: 'ready' as const,
      },
    },
    executionSnapshot: {
      profile: { modelId: 'provider/model', thinkingLevel: 'medium' },
      authorizationCeiling: 'yolo' as const,
    },
    now: 4000,
  }
}

describe('SQLite Session lifecycle repository: Chats', () => {
  beforeEach(async () => {
    temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-lifecycle-chat-'))
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  it('creates a Chat with no project, bound to the Chat folder it owns', async () => {
    const layer = makeSessionLifecycleTestLayer(path.join(temporaryRoot, 'chat.sqlite'))
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const repository = yield* SessionLifecycleRepository
        const response = yield* repository.execute(chatLifecycleInput())
        const replay = yield* repository.execute(chatLifecycleInput())
        const sql = yield* SqlClient.SqlClient
        const rows = yield* sql<{
          readonly project_path: string | null
          readonly bound_workspace_id: string
          readonly workspace_project_path: string | null
          readonly kind: string
          readonly working_path: string
          readonly owned_workspace_id: string | null
        }>`
          SELECT
            sessions.project_path,
            session_workspace_bindings.workspace_id AS bound_workspace_id,
            workspace_resources.project_path AS workspace_project_path,
            workspace_resources.kind,
            workspace_resources.working_path,
            session_chat_folders.workspace_id AS owned_workspace_id
          FROM sessions
          JOIN session_workspace_bindings ON session_workspace_bindings.session_id = sessions.id
          JOIN workspace_resources
            ON workspace_resources.id = session_workspace_bindings.workspace_id
          LEFT JOIN session_chat_folders ON session_chat_folders.session_id = sessions.id
          WHERE sessions.id = ${'session-chat'}
        `
        return { response, replay, row: rows[0] }
      }).pipe(Effect.provide(layer)),
    )

    expect(result.response.outcome).toEqual({
      operation: 'create',
      effect: 'created-root',
      sessionId: 'session-chat',
      workspaceId: 'workspace-chat',
    })
    expect(result.replay).toEqual({ ...result.response, replayed: true })
    expect(result.row).toEqual({
      project_path: null,
      bound_workspace_id: 'workspace-chat',
      workspace_project_path: null,
      kind: 'chat-folder',
      working_path: CHAT_FOLDER,
      owned_workspace_id: 'workspace-chat',
    })
  })

  // A first message of attachments alone has no words: the Chat shows what a project Session
  // started by one does until the Title model names it, not a title made from nothing.
  it.each([
    ['titles a Chat from its first message', 'Split the rent', 'Split the rent', 'provisional'],
    ['gives a Chat with a blank first message the default title', '', 'New session', 'default'],
    [
      'gives a Chat with a first message of spaces the default title',
      ' \n ',
      'New session',
      'default',
    ],
  ])('%s until the Title model names it', async (_case, firstMessage, title, titleSource) => {
    const layer = makeSessionLifecycleTestLayer(path.join(temporaryRoot, 'title.sqlite'))
    const row = await Effect.runPromise(
      Effect.gen(function* () {
        const repository = yield* SessionLifecycleRepository
        yield* repository.execute(chatLifecycleInput(firstMessage))
        const sql = yield* SqlClient.SqlClient
        const rows = yield* sql<{ readonly title: string; readonly title_source: string }>`
          SELECT title, title_source FROM sessions WHERE id = ${'session-chat'}
        `
        return rows[0]
      }).pipe(Effect.provide(layer)),
    )

    expect(row).toEqual({ title, title_source: titleSource })
  })
})
