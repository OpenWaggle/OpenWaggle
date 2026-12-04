import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { SessionId, WorkspaceId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionLifecyclePreparationService } from '../../ports/session-lifecycle-preparation-service'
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
