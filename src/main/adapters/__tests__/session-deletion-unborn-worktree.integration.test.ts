import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import * as SqlClient from 'effect/sql/SqlClient'
import type { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NoopActionRunServiceLayer } from '../../application/__tests__/action-run-service-test-layer'
import { NoopWorkspacePreparationLayer } from '../../application/__tests__/workspace-preparation-test-layer'
import {
  SessionProjectionRepository,
  type SessionProjectionRepositoryShape,
} from '../../ports/session-projection-repository'
import { SessionTranscriptFiles } from '../../ports/session-transcript-files'
import { createSession } from '../../store/session-details'
import { runStoreEffect } from '../../store/store-runtime'
import { resolveLifecycleWorkspace } from '../sqlite-session-lifecycle-support'
import { SqliteSessionProjectionRepositoryLive } from '../sqlite-session-projection-repository'
import { SqliteSessionWorkspaceResourceRepositoryLive } from '../sqlite-session-workspace-resource-repository'

const execFileAsync = promisify(execFile)
const TEST_TIMEOUT_MS = 60_000

const state = vi.hoisted(() => ({ userDataDir: '' }))

vi.mock('electron', () => ({
  app: { getPath: () => state.userDataDir },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value, 'utf8'),
    decryptString: (value: Buffer) => value.toString('utf8'),
  },
}))

const logged = vi.hoisted(() => {
  const lines: { level: string; message: string; data: unknown }[] = []
  return { lines }
})

vi.mock('../../logger', () => ({
  createLogger: () => ({
    debug: () => undefined,
    info: () => undefined,
    warn: (message: string, data: unknown) => logged.lines.push({ level: 'warn', message, data }),
    error: (message: string, data: unknown) => logged.lines.push({ level: 'error', message, data }),
  }),
}))

/** The worktree removals and removal checks asked of Git, by folder. */
const asked = vi.hoisted(() => {
  const folders: string[] = []
  return { folders }
})

vi.mock('../git/worktree', async (importOriginal) => {
  const real = await importOriginal<typeof import('../git/worktree')>()
  const removeGitWorktree: typeof real.removeGitWorktree = (projectPath, payload) => {
    asked.folders.push(payload.path)
    return real.removeGitWorktree(projectPath, payload)
  }
  const validateGitWorktreeRemoval: typeof real.validateGitWorktreeRemoval = (
    projectPath,
    payload,
  ) => {
    asked.folders.push(payload.path)
    return real.validateGitWorktreeRemoval(projectPath, payload)
  }
  return { ...real, removeGitWorktree, validateGitWorktreeRemoval }
})

type LifecycleState = 'pending' | 'ready' | 'materializing' | 'releasing'

/*
 * A Session whose New worktree was picked and never made: nothing was sent, so no folder and no
 * branch exist, only a pending Workspace row. Deleting it journaled the planned folder as its
 * worktree. The Session's row was deleted, the Host then refused to remove a worktree whose
 * Workspace was not ready, and the delete failed with the Session gone and the row left.
 */
describe('deleting a Session whose worktree is not an ordinary one', () => {
  let project = ''

  beforeEach(async () => {
    state.userDataDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-unborn-')))
    project = path.join(state.userDataDir, 'project')
    logged.lines.length = 0
    asked.folders.length = 0
    const { resetAppRuntimeForTests } = await import('../../runtime')
    await resetAppRuntimeForTests()
  })

  afterEach(async () => {
    const { resetAppRuntimeForTests } = await import('../../runtime')
    await resetAppRuntimeForTests()
    await fs.rm(state.userDataDir, { recursive: true, force: true })
  })

  async function createProject(withCommit: boolean) {
    await execFileAsync('git', ['init', '--quiet', '-b', 'main', project])
    if (!withCommit) return
    const asTester = ['-c', 'user.name=Tester', '-c', 'user.email=tester@example.com']
    await execFileAsync('git', [
      ...['-C', project, ...asTester],
      ...['commit', '--quiet', '--allow-empty', '-m', 'first'],
    ])
  }

  /** A Session bound to a managed worktree's Workspace in `lifecycle`, as the Host records one. */
  async function sessionInWorktree(name: string, lifecycle: LifecycleState) {
    const session = await createSession({ projectPath: project, piSessionId: name })
    const workspaceId = `workspace-${name}`
    const workingPath = path.join(state.userDataDir, 'worktrees', workspaceId)
    await runStoreEffect(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* resolveLifecycleWorkspace(
              sql,
              {
                mode: 'provisioned',
                workspace: {
                  id: workspaceId,
                  projectPath: project,
                  kind: 'managed-worktree',
                  workingPath,
                  lifecycleState: 'pending',
                  worktreeBranch: `ow/${name}`,
                },
              },
              undefined,
              Date.now(),
            )
            yield* sql`UPDATE workspace_resources SET lifecycle_state = ${lifecycle}
              WHERE id = ${workspaceId}`
            yield* sql`INSERT INTO session_workspace_bindings (session_id, workspace_id, bound_at)
              VALUES (${session.id}, ${workspaceId}, ${Date.now()})`
            yield* sql`UPDATE sessions SET environment_mode = ${'worktree'} WHERE id = ${session.id}`
          }),
        )
      }),
    )
    return { sessionId: session.id, workspaceId, workingPath }
  }

  /** The Host's own repository: its store, its worktree prune and its removal admission. */
  function withRepository<A, E>(
    use: (repository: SessionProjectionRepositoryShape) => Effect.Effect<A, E>,
  ) {
    return runStoreEffect(
      Effect.gen(function* () {
        return yield* use(yield* SessionProjectionRepository)
      }).pipe(
        Effect.provide(SqliteSessionProjectionRepositoryLive),
        Effect.provide(NoopActionRunServiceLayer),
        Effect.provide(NoopWorkspacePreparationLayer),
        Effect.provide(SqliteSessionWorkspaceResourceRepositoryLive),
        Effect.provideService(
          SessionTranscriptFiles,
          SessionTranscriptFiles.of({ listTranscriptFiles: () => Effect.succeed([]) }),
        ),
      ),
    )
  }

  const deleteSession = (id: SessionId) => withRepository((repository) => repository.delete(id))

  async function rowsOf(sessionId: string, workspaceId: string) {
    return runStoreEffect(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const rows = yield* sql`
          SELECT
            (SELECT COUNT(*) FROM sessions WHERE id = ${sessionId}) AS session,
            (SELECT COUNT(*) FROM session_workspace_bindings
             WHERE session_id = ${sessionId}) AS binding,
            (SELECT COUNT(*) FROM workspace_resources WHERE id = ${workspaceId}) AS workspace,
            (SELECT COUNT(*) FROM session_deletion_operations
             WHERE session_id = ${sessionId}) AS journal
        `
        return rows[0]
      }),
    )
  }

  const GONE = { session: 0, binding: 0, workspace: 0, journal: 0 }

  it.each([
    ['a repository with commits', true],
    ['a repository with no commit yet', false],
  ])(
    'deletes one whose new worktree was never made, with its Workspace, in %s',
    async (_what, withCommit) => {
      await createProject(withCommit)
      const unborn = await sessionInWorktree('unborn', 'pending')

      await deleteSession(unborn.sessionId)

      await expect(rowsOf(unborn.sessionId, unborn.workspaceId)).resolves.toEqual(GONE)
      // Nothing was made, so Git is asked about no worktree, and nothing is logged.
      expect(asked.folders).toEqual([])
      expect(logged.lines).toEqual([])
    },
    TEST_TIMEOUT_MS,
  )

  // Another Session was moved to the same planned worktree: its Workspace is not this one's to drop.
  it(
    'keeps a planned worktree that another Session is bound to',
    async () => {
      await createProject(true)
      const first = await sessionInWorktree('first', 'pending')
      const peer = await createSession({ projectPath: project, piSessionId: 'peer' })
      await runStoreEffect(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          yield* sql`INSERT INTO session_workspace_bindings (session_id, workspace_id, bound_at)
            VALUES (${peer.id}, ${first.workspaceId}, ${Date.now()})`
        }),
      )

      await deleteSession(first.sessionId)

      await expect(rowsOf(first.sessionId, first.workspaceId)).resolves.toEqual({
        ...GONE,
        workspace: 1,
      })
      await expect(rowsOf(peer.id, first.workspaceId)).resolves.toMatchObject({ binding: 1 })
      expect(logged.lines).toEqual([])
    },
    TEST_TIMEOUT_MS,
  )

  // The Host refuses to remove such a worktree, and that was found out after the row was gone.
  it.each(['materializing', 'releasing'] as const)(
    'refuses, and keeps the Session, while its worktree is %s',
    async (lifecycle) => {
      await createProject(true)
      const changing = await sessionInWorktree('changing', lifecycle)

      await expect(deleteSession(changing.sessionId)).rejects.toMatchObject({
        cause: {
          message:
            'Session deletion was refused because its worktree is being changed. Try again when that has finished.',
        },
      })

      await expect(rowsOf(changing.sessionId, changing.workspaceId)).resolves.toEqual({
        session: 1,
        binding: 1,
        workspace: 1,
        journal: 0,
      })
    },
    TEST_TIMEOUT_MS,
  )

  describe('left by a deletion from before that deleted the Workspace too', () => {
    /** What that deletion left: the journal at its cleanup, the pending row, and no Session. */
    async function leftByAnOldDeletion() {
      const left = await sessionInWorktree('left', 'pending')
      await runStoreEffect(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          const now = Date.now()
          yield* sql`
            INSERT INTO session_deletion_operations (
              session_id, phase, project_path, worktree_project_path, worktree_path,
              created_at, updated_at
            ) VALUES (
              ${left.sessionId}, ${'checkpoint-ref-cleanup-pending'}, ${project}, ${project},
              ${left.workingPath}, ${now}, ${now}
            )
          `
          yield* sql`DELETE FROM session_workspace_bindings WHERE session_id = ${left.sessionId}`
          yield* sql`DELETE FROM sessions WHERE id = ${left.sessionId}`
        }),
      )
      return left
    }

    const recover = () =>
      withRepository((repository) => repository.recoverPendingDeletions?.() ?? Effect.void)

    it(
      'is forgotten when the Host starts, and its deletion ends',
      async () => {
        await createProject(true)
        const left = await leftByAnOldDeletion()
        await expect(rowsOf(left.sessionId, left.workspaceId)).resolves.toEqual({
          ...GONE,
          workspace: 1,
          journal: 1,
        })

        await recover()

        await expect(rowsOf(left.sessionId, left.workspaceId)).resolves.toEqual(GONE)
        expect(logged.lines).toEqual([])
      },
      TEST_TIMEOUT_MS,
    )

    it(
      'leaves a planned worktree that a Session is bound to',
      async () => {
        await createProject(true)
        const waiting = await sessionInWorktree('waiting', 'pending')

        await recover()

        await expect(rowsOf(waiting.sessionId, waiting.workspaceId)).resolves.toEqual({
          session: 1,
          binding: 1,
          workspace: 1,
          journal: 0,
        })
      },
      TEST_TIMEOUT_MS,
    )
  })
})
