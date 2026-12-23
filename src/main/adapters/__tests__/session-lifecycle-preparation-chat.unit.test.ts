import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import { SessionId, WorkspaceId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ForkAgentKernelSessionInput } from '../../ports/agent-kernel-service'
import { SessionLifecyclePreparationService } from '../../ports/session-lifecycle-preparation-service'
import { describeLocalSessionServerError } from '../../session-host/local-session-server-frame'
import { makeLifecyclePreparationLayer } from './session-lifecycle-preparation-test-support'

const chatRequest = {
  contractVersion: 2 as const,
  requestId: 'request-chat',
  idempotencyKey: 'create-chat',
  command: { operation: 'create' as const, chat: { firstMessage: 'Split the rent, please' } },
}

const identities = {
  sessionId: SessionId('5e551011-chat-4000-8000-000000000000'),
  workspaceId: WorkspaceId('workspace-chat'),
}

describe('Session lifecycle preparation: Chats', () => {
  let home = ''

  beforeEach(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-lifecycle-chat-'))
    vi.stubEnv('HOME', home)
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await fs.rm(home, { recursive: true, force: true })
  })

  it('makes the Chat folder under ~/.openwaggle/chats and starts the Pi session there', async () => {
    const createdProjects: string[] = []
    const layer = makeLifecyclePreparationLayer(path.join(home, 'prepare.sqlite'), createdProjects)
    const { attempt, folderExists } = await Effect.runPromise(
      Effect.gen(function* () {
        const service = yield* SessionLifecyclePreparationService
        const prepared = yield* service.prepare({
          callerId: 'gui:local-user',
          identities,
          request: chatRequest,
        })
        const folderPath =
          prepared.workspacePlan.mode === 'provisioned'
            ? prepared.workspacePlan.workspace.workingPath
            : ''
        const exists = yield* Effect.promise(() =>
          fs.stat(folderPath).then((stat) => stat.isDirectory()),
        )
        return { attempt: prepared, folderExists: exists }
      }).pipe(Effect.provide(layer)),
    )

    const chats = path.join(home, '.openwaggle', 'chats')
    expect(attempt.workspacePlan).toEqual({
      mode: 'provisioned',
      workspace: {
        id: 'workspace-chat',
        projectPath: null,
        kind: 'chat-folder',
        workingPath: expect.stringMatching(
          new RegExp(`^${chats}/\\d{4}-\\d{2}-\\d{2}-split-the-rent-please-5e551011$`),
        ),
        lifecycleState: 'ready',
      },
    })
    expect(folderExists).toBe(true)
    expect(createdProjects).toEqual([
      attempt.workspacePlan.mode === 'provisioned'
        ? attempt.workspacePlan.workspace.workingPath
        : '',
    ])
  })

  // Review of PR #580: the Chat folder, then the `chats` folder whose names hold the first words
  // of each Chat, took the default mode, so other local users could read or list them. POSIX
  // only: Windows has no file mode bits.
  it.skipIf(process.platform === 'win32').each([
    ['leaving a chats folder that is there as it was', 'there', 0o755],
    ['making the chats folder private when it is not there yet', 'missing', 0o700],
  ])('makes the Chat folder private to its owner, %s', async (_case, chatsFolder, chatsMode) => {
    const openwaggle = path.join(home, '.openwaggle')
    const chats = path.join(openwaggle, 'chats')
    const defaultMode = path.join(home, 'made-with-the-default-mode')
    await fs.mkdir(defaultMode)
    if (chatsFolder === 'there') {
      await fs.mkdir(openwaggle)
      await fs.mkdir(chats)
      await fs.chmod(chats, 0o755)
    }
    const layer = makeLifecyclePreparationLayer(path.join(home, 'private.sqlite'), [])
    const attempt = await Effect.runPromise(
      Effect.gen(function* () {
        const service = yield* SessionLifecyclePreparationService
        return yield* service.prepare({
          callerId: 'gui:local-user',
          identities,
          request: chatRequest,
        })
      }).pipe(Effect.provide(layer)),
    )

    const folderPath =
      attempt.workspacePlan.mode === 'provisioned'
        ? attempt.workspacePlan.workspace.workingPath
        : ''
    expect((await fs.stat(folderPath)).mode & 0o777).toBe(0o700)
    expect((await fs.stat(chats)).mode & 0o777).toBe(chatsMode)
    expect((await fs.stat(openwaggle)).mode & 0o777).toBe((await fs.stat(defaultMode)).mode & 0o777)
  })

  it('removes the still-empty Chat folder when the create is discarded', async () => {
    const layer = makeLifecyclePreparationLayer(path.join(home, 'discard.sqlite'), [])
    const entries = await Effect.runPromise(
      Effect.gen(function* () {
        const service = yield* SessionLifecyclePreparationService
        const attempt = yield* service.prepare({
          callerId: 'gui:local-user',
          identities,
          request: chatRequest,
        })
        yield* service.discard({ attempt, reason: 'rejected' })
        return yield* Effect.promise(() => fs.readdir(path.join(home, '.openwaggle', 'chats')))
      }).pipe(Effect.provide(layer)),
    )

    expect(entries).toEqual([])
  })
})

/**
 * A Host that stopped between making a Chat folder and committing the create left an empty folder
 * nothing removed: the attempt it recovers records only the Pi file.
 */
describe('Session lifecycle preparation recovery: Chat folders', () => {
  let home = ''

  beforeEach(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-lifecycle-chat-recovery-'))
    vi.stubEnv('HOME', home)
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await fs.rm(home, { recursive: true, force: true })
  })

  /** Prepares a Chat, runs `beforeRecovery` as the Host stops before the commit, then recovers. */
  function recoverAfterStop(
    name: string,
    beforeRecovery: (
      sql: SqlClient.SqlClient,
      folderPath: string,
    ) => Effect.Effect<void, unknown> = () => Effect.void,
  ) {
    const layer = makeLifecyclePreparationLayer(path.join(home, `${name}.sqlite`), [])
    return Effect.runPromise(
      Effect.gen(function* () {
        const service = yield* SessionLifecyclePreparationService
        const attempt = yield* service.prepare({
          callerId: 'gui:local-user',
          identities,
          request: chatRequest,
        })
        const folderPath =
          attempt.workspacePlan.mode === 'provisioned'
            ? attempt.workspacePlan.workspace.workingPath
            : ''
        yield* beforeRecovery(yield* SqlClient.SqlClient, folderPath)
        yield* service.recoverPending
        return folderPath
      }).pipe(Effect.provide(layer)),
    )
  }

  function exists(target: string) {
    return fs.stat(target).then(
      () => true,
      () => false,
    )
  }

  it('removes the empty Chat folder of a create that never committed', async () => {
    const folderPath = await recoverAfterStop('empty')

    expect(await exists(folderPath)).toBe(false)
    expect(await exists(path.dirname(folderPath))).toBe(true)
  })

  it('keeps the folder when something was written to it', async () => {
    const folderPath = await recoverAfterStop('written', (_sql, folder) =>
      Effect.promise(() => fs.writeFile(path.join(folder, 'notes.md'), 'Rent')),
    )

    expect(await fs.readdir(folderPath)).toEqual(['notes.md'])
  })

  it('keeps the Chat folder of a create that committed', async () => {
    const folderPath = await recoverAfterStop('committed', (sql) =>
      sql`INSERT INTO sessions (id, project_path) VALUES (${identities.sessionId}, ${''})`.pipe(
        Effect.asVoid,
      ),
    )

    expect(await exists(folderPath)).toBe(true)
  })

  // Folder names end with only the start of the Session id, which another Chat can share.
  it("keeps another Chat's empty folder whose name ends the same way", async () => {
    const chats = path.join(home, '.openwaggle', 'chats')
    const other = path.join(chats, '2026-11-30-plan-a-trip-5e551011')
    await recoverAfterStop('shared-short-id', (sql) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => fs.mkdir(other))
        yield* sql`
          INSERT INTO workspace_resources (id, project_path, kind, working_path)
          VALUES (${'workspace-other'}, ${''}, ${'chat-folder'}, ${other})
        `
      }),
    )

    expect(await exists(other)).toBe(true)
  })
})

const forkChatRequest = {
  contractVersion: 2 as const,
  requestId: 'request-fork-chat',
  idempotencyKey: 'fork-chat',
  command: {
    operation: 'fork' as const,
    sourceSessionId: 'chat-source',
    position: 'before' as const,
  },
}

describe('Session lifecycle preparation: a fork of a Chat (ADR 0105)', () => {
  let home = ''

  beforeEach(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-lifecycle-chat-fork-'))
    vi.stubEnv('HOME', home)
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await fs.rm(home, { recursive: true, force: true })
  })

  function prepareFork(callerId: string, forkInputs: ForkAgentKernelSessionInput[]) {
    const layer = makeLifecyclePreparationLayer(
      path.join(home, 'prepare.sqlite'),
      [],
      '/project',
      {},
      'medium',
      [],
      forkInputs,
    )
    return Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`
          INSERT INTO sessions (id, project_path, title, last_active_node_id)
          VALUES (${'chat-source'}, ${null}, ${'Split the rent'}, ${'chat-node'})
        `
        yield* sql`
          INSERT INTO workspace_resources (id, project_path, kind, working_path)
          VALUES (${'workspace-source'}, ${null}, ${'chat-folder'}, ${'/home/chats/source-folder'})
        `
        yield* sql`
          INSERT INTO session_workspace_bindings (session_id, workspace_id)
          VALUES (${'chat-source'}, ${'workspace-source'})
        `
        yield* sql`
          INSERT INTO session_chat_folders (session_id, workspace_id)
          VALUES (${'chat-source'}, ${'workspace-source'})
        `
        yield* sql`
          INSERT INTO session_execution_profiles (
            session_id, profile_json, resolved_agent_snapshot_json, authorization_ceiling
          ) VALUES (${'chat-source'}, ${'{"modelId":"provider/parent","thinkingLevel":"high"}'}, ${null}, ${'yolo'})
        `
        const service = yield* SessionLifecyclePreparationService
        return yield* service.prepare({
          callerId,
          identities,
          request: forkChatRequest,
        })
      }).pipe(Effect.provide(layer)),
    )
  }

  it('makes a Chat folder of its own and forks the Pi session from the source folder', async () => {
    const forkInputs: ForkAgentKernelSessionInput[] = []
    const prepared = await prepareFork('gui:local-user', forkInputs)

    expect(prepared.workspacePlan).toMatchObject({
      mode: 'provisioned',
      workspace: {
        projectPath: null,
        kind: 'chat-folder',
        workingPath: expect.stringContaining(path.join(home, '.openwaggle', 'chats')),
      },
    })
    expect(forkInputs).toMatchObject([
      { session: { projectPath: null, chatFolderPath: '/home/chats/source-folder' } },
    ])
  })

  it('is refused to a caller that is not the person, like every Chat', async () => {
    const failure = await prepareFork('session-agent:someone', []).catch((error: unknown) => error)

    expect(describeLocalSessionServerError(failure)).toContain('fork-chat-not-permitted')
  })
})
