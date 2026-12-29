import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as SqlClient from 'effect/sql/SqlClient'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ActionCatalogService,
  type ActionCatalogServiceShape,
} from '../../../ports/action-catalog-service'
import {
  GitWorktreeService,
  type GitWorktreeServiceShape,
} from '../../../ports/git-worktree-service'
import { WorkspaceExecutionAdmission } from '../../../ports/workspace-execution-admission'
import { WorkspacePreparationService } from '../../../ports/workspace-preparation-service'
import * as SqliteClient from '../../../services/sqlite-client'
import { createActionWorkspaceAdmission } from '../action-workspace-admission'

const execGate = Promise.withResolvers<void>()
const executorStarted = Promise.withResolvers<void>()

vi.mock('../preparation-process', () => ({
  createPreparationExecutor: () => {
    const execute = async () => {
      executorStarted.resolve()
      await execGate.promise
      return { exitCode: 0, environment: {} }
    }
    return Object.assign(execute, { shutdown: async () => undefined })
  },
}))

vi.mock('../../../session-host/session-host-events', () => ({
  getSessionHostEventRuntime: () => ({
    liveness: { acquire: () => () => undefined },
  }),
}))

const { HostWorkspacePreparationServiceLive } =
  await import('../host-workspace-preparation-service')

describe('HostWorkspacePreparationServiceLive.startSetup workspace fence', () => {
  let root = ''

  afterEach(async () => {
    execGate.resolve()
    if (root) await fs.rm(root, { recursive: true, force: true })
  })

  it('releases admission.withWorkspaceMutation once background setup has started', async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-bg-fence-')))
    const projectPath = path.join(root, 'repo')
    const workspacePath = path.join(root, 'wt')
    await Promise.all([
      fs.mkdir(projectPath, { recursive: true }),
      fs.mkdir(workspacePath, { recursive: true }),
    ])

    const workspace = {
      workspaceId: 'ws-bg-1',
      projectPath,
      workspacePath,
      sessionId: 'sess-bg-1',
    }

    const sqlLayer = SqliteClient.layer({ filename: ':memory:' })
    const admissionLayer = Layer.effect(
      WorkspaceExecutionAdmission,
      Effect.map(SqlClient.SqlClient, createActionWorkspaceAdmission),
    )
    const catalogLayer = Layer.succeed(
      ActionCatalogService,
      fromPartial<ActionCatalogServiceShape>({
        read: () =>
          Effect.succeed({
            revision: 'rev-1',
            actions: [],
            profiles: [{ definition: { id: 'default', name: 'Default' }, source: 'local' }],
            preparation: [
              {
                definition: {
                  id: 'setup-bg',
                  profileId: 'default',
                  phase: 'setup',
                  invocation: { type: 'command', command: 'echo hi', directory: '.' },
                  runInBackground: true,
                },
                source: 'local',
                review: 'enabled',
              },
            ],
          }),
      }),
    )
    const gitLayer = Layer.succeed(GitWorktreeService, fromPartial<GitWorktreeServiceShape>({}))

    const baseLayer = Layer.mergeAll(sqlLayer, catalogLayer, gitLayer).pipe(
      Layer.provideMerge(admissionLayer.pipe(Layer.provide(sqlLayer))),
    )
    const fullLayer = HostWorkspacePreparationServiceLive.pipe(Layer.provideMerge(baseLayer))

    const acquiredWhileRunning = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          yield* sql`CREATE TABLE sessions(id TEXT PRIMARY KEY, archived INTEGER)`
          yield* sql`CREATE TABLE workspace_resources(id TEXT PRIMARY KEY, project_path TEXT, working_path TEXT, lifecycle_state TEXT)`
          yield* sql`CREATE TABLE session_workspace_bindings(session_id TEXT, workspace_id TEXT)`
          yield* sql`CREATE TABLE workspace_preparation(workspace_id TEXT PRIMARY KEY, revision INTEGER NOT NULL, state_json TEXT NOT NULL)`
          yield* sql`INSERT INTO sessions VALUES (${workspace.sessionId}, 0)`
          yield* sql`INSERT INTO workspace_resources VALUES (${workspace.workspaceId}, ${projectPath}, ${workspacePath}, 'ready')`
          yield* sql`INSERT INTO session_workspace_bindings VALUES (${workspace.sessionId}, ${workspace.workspaceId})`

          const prep = yield* WorkspacePreparationService
          const admission = yield* WorkspaceExecutionAdmission
          const captured = yield* prep.capture(workspace)
          const started = yield* prep.startSetup(workspace, captured.revision)
          expect(started.setup.status).toBe('running')

          // Background setup is still running (execGate unresolved); a sibling workspace mutation
          // (such as ActionRunService.start) must acquire the fence immediately without stalling.
          yield* Effect.promise(() => executorStarted.promise)
          const result = yield* admission.withWorkspaceMutation(
            workspace.workspaceId,
            Effect.succeed('acquired-while-background-setup-running'),
          )
          execGate.resolve()
          return result
        }).pipe(Effect.provide(fullLayer)),
      ),
    )

    expect(acquiredWhileRunning).toBe('acquired-while-background-setup-running')
  })
})
