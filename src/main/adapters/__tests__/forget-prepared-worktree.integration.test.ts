import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetPreparedWorktree } from '../../application/prepared-worktree-removal'
import { ActionRunService, type ActionRunServiceShape } from '../../ports/action-run-service'
import { runStoreEffect } from '../../store/store-runtime'
import { SqliteSessionWorkspaceResourceRepositoryLive } from '../sqlite-session-workspace-resource-repository'
import { sessionInWorktree } from './session-deletion-worktree.test-support'

const state = vi.hoisted(() => ({ userDataDir: '' }))

vi.mock('electron', () => ({
  app: { getPath: () => state.userDataDir },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value, 'utf8'),
    decryptString: (value: Buffer) => value.toString('utf8'),
  },
}))

/** Git is never asked: the project folder is gone, so it could not check the worktree. */
const git = vi.hoisted(() => {
  const asked: string[] = []
  return { asked }
})
vi.mock('../git/worktree', async (importOriginal) => {
  const real = await importOriginal<typeof import('../git/worktree')>()
  return {
    ...real,
    removeGitWorktree: (...args: unknown[]) => {
      git.asked.push('remove')
      return Promise.reject(new Error(`Git was asked: ${String(args[0])}`))
    },
    validateGitWorktreeRemoval: (...args: unknown[]) => {
      git.asked.push('validate')
      return Promise.reject(new Error(`Git was asked: ${String(args[0])}`))
    },
  }
})

const runs = vi.hoisted(() => {
  const stopped: string[] = []
  const fenced: string[] = []
  return { stopped, fenced }
})

const actions: ActionRunServiceShape = {
  start: () => Effect.fail(new Error('No action runs here.')),
  list: () => Effect.succeed([]),
  output: () => Effect.fail(new Error('No action runs here.')),
  stop: () => Effect.fail(new Error('No action runs here.')),
  stopWorkspaceRuns: (workspaceId) => Effect.sync(() => void runs.stopped.push(workspaceId)),
  stopWorkspaceServices: () => Effect.void,
  withWorkspaceMutation: (workspaceId, operation) =>
    Effect.suspend(() => {
      runs.fenced.push(workspaceId)
      return operation
    }),
  recoverAfterHostLoss: Effect.void,
  cleanupDeletedWorkspaces: Effect.void,
}

function sql<A>(query: (client: SqlClient.SqlClient) => Effect.Effect<A, unknown>) {
  return runStoreEffect(Effect.flatMap(SqlClient.SqlClient, query))
}

/** `forgetPreparedWorktree` as a deletion asks it, with this test's Action runs. */
function forget(projectPath: string, workingPath: string, actionFenceHeld = false) {
  return runStoreEffect(
    forgetPreparedWorktree(projectPath, workingPath, { actionFenceHeld }).pipe(
      Effect.provide(SqliteSessionWorkspaceResourceRepositoryLive),
      Effect.provideService(ActionRunService, actions),
    ),
  )
}

async function workspaceState(workspaceId: string) {
  const rows = await sql(
    (client) => client<{ readonly lifecycle_state: string }>`
      SELECT lifecycle_state FROM workspace_resources WHERE id = ${workspaceId}
    `,
  )
  return rows[0]?.lifecycle_state ?? null
}

/*
 * #634: a deleted Session's managed worktree whose project folder no longer exists. OpenWaggle
 * forgets its Workspace and leaves the folder as it is: no cleanup command, no Git.
 */
describe('forgetPreparedWorktree', () => {
  let project = ''

  beforeEach(async () => {
    state.userDataDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-forget-')))
    project = path.join(state.userDataDir, 'project-gone')
    git.asked.length = 0
    runs.stopped.length = 0
    runs.fenced.length = 0
    const { resetAppRuntimeForTests } = await import('../../runtime')
    await resetAppRuntimeForTests()
  })

  afterEach(async () => {
    const { resetAppRuntimeForTests } = await import('../../runtime')
    await resetAppRuntimeForTests()
    await fs.rm(state.userDataDir, { recursive: true, force: true })
  })

  /** A made worktree folder with work in it, its Workspace in `lifecycle`, and its Session gone. */
  async function unboundWorktree(name: string, lifecycle: 'ready' | 'materializing' = 'ready') {
    const bound = await sessionInWorktree({ project, root: state.userDataDir, name, lifecycle })
    await fs.mkdir(bound.workingPath, { recursive: true })
    await fs.writeFile(path.join(bound.workingPath, 'notes.txt'), 'not committed\n')
    await sql(
      (client) =>
        client`DELETE FROM session_workspace_bindings WHERE workspace_id = ${bound.workspaceId}`,
    )
    return bound
  }

  it('forgets the Workspace once its runs are stopped, and leaves the folder alone', async () => {
    const worktree = await unboundWorktree('forgotten')

    await expect(forget(project, worktree.workingPath)).resolves.toBe(true)

    expect(runs.fenced).toEqual([worktree.workspaceId])
    expect(runs.stopped).toEqual([worktree.workspaceId])
    await expect(workspaceState(worktree.workspaceId)).resolves.toBeNull()
    await expect(fs.readFile(path.join(worktree.workingPath, 'notes.txt'), 'utf8')).resolves.toBe(
      'not committed\n',
    )
    expect(git.asked).toEqual([])
  })

  it('takes the Workspace mutation fence only when the caller does not hold it', async () => {
    const worktree = await unboundWorktree('fence-held')

    await expect(forget(project, worktree.workingPath, true)).resolves.toBe(true)

    expect(runs.fenced).toEqual([])
    expect(runs.stopped).toEqual([worktree.workspaceId])
  })

  it('refuses while a Session is still bound to the Workspace', async () => {
    const bound = await sessionInWorktree({
      project,
      root: state.userDataDir,
      name: 'still-bound',
      lifecycle: 'ready',
    })

    await expect(forget(project, bound.workingPath)).resolves.toBe(false)

    expect(runs.stopped).toEqual([])
    await expect(workspaceState(bound.workspaceId)).resolves.toBe('ready')
  })

  it('refuses while the Workspace is changing', async () => {
    const worktree = await unboundWorktree('changing', 'materializing')

    await expect(forget(project, worktree.workingPath)).resolves.toBe(false)

    expect(runs.stopped).toEqual([])
    await expect(workspaceState(worktree.workspaceId)).resolves.toBe('materializing')
  })

  it('refuses when more than one Workspace names the folder', async () => {
    const worktree = await unboundWorktree('shared')
    await sql(
      (client) => client`
        INSERT INTO workspace_resources (
          id, project_path, kind, working_path, lifecycle_state, created_at, updated_at
        ) VALUES (
          ${'other-project-workspace'}, ${'/other'}, ${'managed-worktree'},
          ${worktree.workingPath}, ${'ready'}, 1, 1
        )
      `,
    )

    await expect(forget(project, worktree.workingPath)).resolves.toBe(false)

    expect(runs.fenced).toEqual([])
    await expect(workspaceState(worktree.workspaceId)).resolves.toBe('ready')
  })
})
