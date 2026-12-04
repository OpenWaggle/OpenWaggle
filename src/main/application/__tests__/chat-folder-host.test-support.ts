import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { SessionId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import * as Effect from 'effect/Effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { afterEach, beforeEach, vi } from 'vitest'

/**
 * A Session Host in this process for Chat folder tests: the real runtime, store and Host UI
 * operations, with the removal fence a running Host provides. Mock `electron` in the test file.
 */
export function installChatFolderHost(state: { userDataDir: string }) {
  const host = { root: '' }
  let releaseEventRuntime: (() => void) | undefined
  beforeEach(async () => {
    host.root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-chat-folder-')))
    state.userDataDir = path.join(host.root, 'user-data')
    await fs.mkdir(state.userDataDir)
    const { resetAppRuntimeForTests } = await import('../../runtime')
    await resetAppRuntimeForTests()
    const { installSessionHostEventRuntime } =
      await import('../../session-host/session-host-events')
    const { SessionHostEventHub } = await import('../session-host-event-hub')
    const { SessionHostLiveness } = await import('../session-host-liveness')
    releaseEventRuntime = installSessionHostEventRuntime({
      eventHub: new SessionHostEventHub(),
      liveness: new SessionHostLiveness({ idleGracePeriodMs: 60_000, requestShutdown: vi.fn() }),
    })
  })
  afterEach(async () => {
    releaseEventRuntime?.()
    releaseEventRuntime = undefined
    const { resetAppRuntimeForTests } = await import('../../runtime')
    await resetAppRuntimeForTests()
    await fs.rm(host.root, { recursive: true, force: true })
  })
  return host
}

async function hostUiModules() {
  const [{ runAppEffect }, { dispatchHostBackedSessionGuiOperation }] = await Promise.all([
    import('../../runtime'),
    import('../host-ui-session-operation-dispatcher'),
  ])
  return { runAppEffect, dispatch: dispatchHostBackedSessionGuiOperation }
}

/** `sessions:create-chat`, as the desktop app sends it. */
export async function createChatThroughHost(firstMessage: string) {
  const { runAppEffect, dispatch } = await hostUiModules()
  return runAppEffect(dispatch('sessions:create-chat', [firstMessage]))
}

/** `sessions:create` in the local checkout of `projectPath`, as the desktop app sends it. */
export async function createProjectSessionThroughHost(projectPath: string) {
  const { runAppEffect, dispatch } = await hostUiModules()
  return runAppEffect(
    dispatch('sessions:create', [
      projectPath,
      { environmentMode: 'local', baseRef: null, startFromOrigin: false },
    ]),
  )
}

/** `sessions:chat-folder-contents`, as the desktop app asks before deleting. */
export async function chatFolderContentsThroughHost(sessionId: SessionId) {
  const { runAppEffect, dispatch } = await hostUiModules()
  return runAppEffect(dispatch('sessions:chat-folder-contents', [sessionId]))
}

/** `sessions:owned-chat-folder-count`, as the desktop app asks before deleting several Sessions. */
export async function ownedChatFolderCountThroughHost(sessionIds: readonly SessionId[]) {
  const { runAppEffect, dispatch } = await hostUiModules()
  return runAppEffect(dispatch('sessions:owned-chat-folder-count', [sessionIds]))
}

/** `sessions:chat-folder-files`, as the header's Files button asks. */
export async function chatFolderFilesThroughHost(sessionId: SessionId) {
  const { runAppEffect, dispatch } = await hostUiModules()
  return runAppEffect(dispatch('sessions:chat-folder-files', [sessionId]))
}

/**
 * Attaches the file at `filePath` to a message to `sessionId` and delivers it, as the Host does
 * when the user sends a message with an attachment.
 */
export async function attachThroughHost(sessionId: SessionId, filePath: string) {
  const [{ runAppEffect }, { SessionControlAttachmentService }] = await Promise.all([
    import('../../runtime'),
    import('../../ports/session-control-attachment-service'),
  ])
  return runAppEffect(
    Effect.gen(function* () {
      const service = yield* SessionControlAttachmentService
      const prepared = yield* service.prepare({
        baseDirectory: path.dirname(filePath),
        entries: [{ path: filePath }],
        ownerCallerId: 'gui:local-user',
        requestId: randomUUID(),
        forChat: true,
      })
      return yield* service.resolve({
        attachmentIds: prepared.map((attachment) => attachment.id),
        sessionId,
        ownerCallerId: 'gui:local-user',
      })
    }),
  )
}

/** `sessions:delete`, as the desktop app sends it. */
export async function deleteThroughHost(sessionId: SessionId) {
  const { runAppEffect, dispatch } = await hostUiModules()
  return runAppEffect(dispatch('sessions:delete', [sessionId]))
}

export function chatFolderOf(chat: Pick<SessionDetail, 'chatFolderPath'>) {
  if (!chat.chatFolderPath) throw new Error('The Session is not a Chat.')
  return chat.chatFolderPath
}

export async function sessionDetail(sessionId: SessionId) {
  const [{ runAppEffect }, { SessionProjectionRepository }] = await Promise.all([
    import('../../runtime'),
    import('../../ports/session-projection-repository'),
  ])
  return runAppEffect(
    Effect.flatMap(SessionProjectionRepository, (repository) => repository.getOptional(sessionId)),
  )
}

/** The Workspace a Session is bound to, or the Workspace record with `workspaceId`. */
export async function workspaceRecord(lookup: { sessionId: SessionId } | { workspaceId: string }) {
  const [{ runAppEffect }, { SessionWorkspaceResourceRepository }] = await Promise.all([
    import('../../runtime'),
    import('../../ports/session-workspace-resource-repository'),
  ])
  return runAppEffect(
    Effect.flatMap(SessionWorkspaceResourceRepository, (repository) =>
      'sessionId' in lookup
        ? repository.getBound(lookup.sessionId)
        : repository.getById(lookup.workspaceId),
    ),
  )
}

async function runSql<A>(query: (sql: SqlClient.SqlClient) => Effect.Effect<A, unknown>) {
  const { runStoreEffect } = await import('../../store/store-runtime')
  return runStoreEffect(Effect.flatMap(SqlClient.SqlClient, query))
}

/**
 * Binds a Session to another Session's Workspace without giving it the folder, as a Worker in its
 * Queen's Chat folder will be (issue #577 slice 7, not built here).
 */
export async function shareWorkspace(sessionId: SessionId, ownerId: SessionId) {
  const owner = await workspaceRecord({ sessionId: ownerId })
  if (!owner) throw new Error('The owner has no Workspace.')
  await runSql(
    (sql) => sql`
      UPDATE session_workspace_bindings SET workspace_id = ${owner.id} WHERE session_id = ${sessionId}
    `,
  )
}

/**
 * Moves a Chat into a project, as **Move to project…** will (issue #577 slice 6, not built here):
 * the Session works in the project's checkout and still owns its Chat folder.
 */
export async function moveChatToProject(sessionId: SessionId, projectPath: string) {
  const workspaceId = `workspace-${randomUUID()}`
  await runSql((sql) =>
    Effect.gen(function* () {
      yield* sql`
        INSERT INTO workspace_resources (
          id, project_path, kind, working_path, lifecycle_state, created_at, updated_at
        ) VALUES (${workspaceId}, ${projectPath}, ${'local'}, ${projectPath}, ${'ready'}, 1, 1)
      `
      yield* sql`
        UPDATE session_workspace_bindings SET workspace_id = ${workspaceId}
        WHERE session_id = ${sessionId}
      `
      yield* sql`UPDATE sessions SET project_path = ${projectPath} WHERE id = ${sessionId}`
    }),
  )
}

/** Points the Workspace record of `sessionId`'s Chat folder at `workingPath`, as a damaged row would. */
export async function pointChatFolderRecordAt(sessionId: SessionId, workingPath: string) {
  const workspace = await workspaceRecord({ sessionId })
  if (!workspace) throw new Error('The Session has no Workspace.')
  await runSql(
    (sql) => sql`
      UPDATE workspace_resources SET working_path = ${workingPath} WHERE id = ${workspace.id}
    `,
  )
}

/** A deletion the Host stopped in, after the Session row went and before its files were cleaned. */
export async function interruptDeletionAfterCommit(sessionId: SessionId) {
  const store = await import('../../store/session-details')
  await store.prepareSessionDeletion(sessionId)
  await store.commitSessionDeletion(sessionId)
}

/** What a starting Session Host does with deletions it stopped in. */
export async function recoverPendingDeletions() {
  const [{ runAppEffect }, { SessionProjectionRepository }] = await Promise.all([
    import('../../runtime'),
    import('../../ports/session-projection-repository'),
  ])
  return runAppEffect(
    Effect.flatMap(
      SessionProjectionRepository,
      (repository) => repository.recoverPendingDeletions?.() ?? Effect.void,
    ),
  )
}

export async function exists(target: string) {
  return fs.access(target).then(
    () => true,
    () => false,
  )
}
