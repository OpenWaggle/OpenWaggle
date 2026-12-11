import type { ChildProcess } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import { SESSION_CONTROL_CONTRACT_VERSION } from '@shared/types/session-control'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { organizeSession } from '../../application/session-organization-service'
import { startProcessHolding } from '../../services/git/__tests__/mutation-lock-other-process.test-support'
import { GitSessionWorkspaceHandoffServiceLive } from '../git-session-workspace-handoff-service'
import { makeSessionControlTestLayer } from './sqlite-session-control-test-layer'
import {
  createHandoffRepository,
  git,
  openWaggleRefs,
  REAL_GIT_TEST_TIMEOUT_MS,
  statusOf,
} from './workspace-handoff-git.test-support'

const SESSION = 'session-moving'
const SOURCE_WORKSPACE = 'workspace-source'
const TARGET_WORKSPACE = 'workspace-existing'

const seen = vi.hoisted(() => {
  const state: {
    rollbacks: number
    failAfterTheWrites: boolean
    beforeTheSourceIsReadAgain: () => Promise<void>
  } = { rollbacks: 0, failAfterTheWrites: false, beforeTheSourceIsReadAgain: async () => undefined }
  return state
})

// A handoff waits a second and a half for another process here, not fifteen minutes.
vi.mock('../../services/git/git-mutation-bounds', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../services/git/git-mutation-bounds')>()
  const HANDOFF_WAIT_MS = 1500
  return { ...real, GIT_HANDOFF_WAIT_LIMIT_MS: HANDOFF_WAIT_MS }
})

vi.mock('../git/workspace-handoff-restore', async (importOriginal) => {
  const real = await importOriginal<typeof import('../git/workspace-handoff-restore')>()
  const restoreWorkspaceHandoffSeed: typeof real.restoreWorkspaceHandoffSeed = (input) => {
    seen.rollbacks += 1
    return real.restoreWorkspaceHandoffSeed(input)
  }
  return { ...real, restoreWorkspaceHandoffSeed }
})

// The source is read again between the handoff's admission and its apply.
vi.mock('../git/workspace-handoff-snapshot', async (importOriginal) => {
  const real = await importOriginal<typeof import('../git/workspace-handoff-snapshot')>()
  const assertWorkspaceMatchesHandoffSeed: typeof real.assertWorkspaceMatchesHandoffSeed = async (
    input,
  ) => {
    await seen.beforeTheSourceIsReadAgain()
    return real.assertWorkspaceMatchesHandoffSeed(input)
  }
  return { ...real, assertWorkspaceMatchesHandoffSeed }
})

// The apply's last step, after everything is written, fails once when a test says so.
vi.mock('../git/workspace-handoff-apply-marker', async (importOriginal) => {
  const real = await importOriginal<typeof import('../git/workspace-handoff-apply-marker')>()
  const clearApplyMarker: typeof real.clearApplyMarker = (workingPath) => {
    if (!seen.failAfterTheWrites) return real.clearApplyMarker(workingPath)
    seen.failAfterTheWrites = false
    return Promise.reject(new Error('The apply was stopped after its writes.'))
  }
  return { ...real, clearApplyMarker }
})

/*
 * A handoff into an existing Workspace whose apply is refused. The service rolled the target
 * back after every refusal. For an apply that never started, because another OpenWaggle process
 * kept the repository, that waited a second time for the same lock, failed, and left the target
 * Workspace, which nothing had touched, marked failed with no way back. Real Git, real SQLite,
 * the real handoff service and another process that holds the repository's lock.
 */
describe('a handoff into an existing Workspace that is refused before it writes', () => {
  let temporaryRoot = ''
  let repository = ''
  let target = ''
  const children: ChildProcess[] = []

  beforeEach(async () => {
    const created = await createHandoffRepository()
    temporaryRoot = await fs.realpath(created.temporaryRoot)
    repository = path.join(temporaryRoot, path.basename(created.repository))
    target = path.join(temporaryRoot, 'existing')
    await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
    await fs.writeFile(path.join(repository, 'src', 'e.txt'), 'edited\n')
    Object.assign(seen, {
      rollbacks: 0,
      failAfterTheWrites: false,
      beforeTheSourceIsReadAgain: async () => undefined,
    })
  })

  afterEach(async () => {
    for (const child of children.splice(0)) child.kill('SIGKILL')
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /** A Session that ran in the repository's own checkout, and the person's other checkout. */
  function insertSessionAndWorkspaces(sql: SqlClient.SqlClient) {
    return Effect.gen(function* () {
      yield* sql`INSERT INTO sessions (id, project_path) VALUES (${SESSION}, ${repository})`
      yield* sql`
        INSERT INTO workspace_resources (
          id, project_path, kind, working_path, lifecycle_state,
          worktree_branch, worktree_start_from_origin, created_at, updated_at
        ) VALUES
          (${SOURCE_WORKSPACE}, ${repository}, ${'local'}, ${repository}, ${'ready'},
           ${null}, ${0}, ${1000}, ${1000}),
          (${TARGET_WORKSPACE}, ${repository}, ${'managed-worktree'}, ${target}, ${'ready'},
           ${'existing'}, ${0}, ${1000}, ${1000})
      `
      yield* sql`
        INSERT INTO session_workspace_bindings (session_id, workspace_id, bound_at)
        VALUES (${SESSION}, ${SOURCE_WORKSPACE}, ${1000})
      `
      yield* sql`
        INSERT INTO session_runs (id, session_id, status, created_at, updated_at)
        VALUES (${'run-moving'}, ${SESSION}, ${'completed'}, ${1000}, ${1000})
      `
      yield* sql`
        INSERT INTO session_control_states (
          session_id, state_revision, active_run_id, queue_state, queue_revision, updated_at
        ) VALUES (${SESSION}, ${0}, ${null}, ${'running'}, ${0}, ${1000})
      `
      // Only a node's existence is read, by the handoff's "does this Session have history" query.
      yield* sql.unsafe(`CREATE TABLE IF NOT EXISTS session_nodes (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE
      )`)
    })
  }

  /** Hands the Session off into the other checkout, and reads what the Host then records. */
  function handOff() {
    const layer = makeSessionControlTestLayer(
      path.join(temporaryRoot, 'moving.sqlite'),
      undefined,
      GitSessionWorkspaceHandoffServiceLive,
    )
    const request = {
      contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
      requestId: 'moving-request',
      idempotencyKey: 'moving-key',
      command: {
        operation: 'handoff',
        sessionId: SESSION,
        workspace: { mode: 'existing', workspaceId: TARGET_WORKSPACE },
      },
    } as const
    return Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* insertSessionAndWorkspaces(sql)
        const { outcome } = yield* organizeSession({ callerId: 'local-user', request })
        const workspaces = yield* sql<{
          readonly lifecycle_state: string
          readonly handoff_seed_state: string
          readonly handoff_seed_ref: string | null
        }>`
          SELECT lifecycle_state, handoff_seed_state, handoff_seed_ref
          FROM workspace_resources WHERE id = ${TARGET_WORKSPACE}
        `
        const bound = yield* sql<{ readonly workspace_id: string }>`
          SELECT workspace_id FROM session_workspace_bindings WHERE session_id = ${SESSION}
        `
        return { outcome, targetWorkspace: workspaces[0], boundTo: bound[0]?.workspace_id }
      }).pipe(Effect.provide(layer)),
    )
  }

  /** The target Workspace as the Host keeps one nothing happened to. */
  const UNTOUCHED = { lifecycle_state: 'ready', handoff_seed_state: 'none', handoff_seed_ref: null }

  it(
    'leaves the target ready when another OpenWaggle process kept the repository, and says so as a conflict',
    async () => {
      const other = await startProcessHolding(path.join(repository, '.git'))
      children.push(other.child)

      const { outcome, targetWorkspace, boundTo } = await handOff()

      expect(outcome).toMatchObject({
        effect: 'rejected',
        code: 'workspace_repository_busy',
        kind: 'conflict',
        message: expect.stringContaining(
          `Another OpenWaggle process (number ${String(other.pid)}) is changing the Git repository at ${path.join(repository, '.git')} and did not finish within 2 seconds.`,
        ),
      })
      expect(seen.rollbacks).toBe(0)
      expect(targetWorkspace).toEqual(UNTOUCHED)
      expect(boundTo).toBe(SOURCE_WORKSPACE)
      await expect(statusOf(target)).resolves.toBe('')
      await expect(openWaggleRefs(repository)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'does not roll back a target the apply refused before its first write',
    async () => {
      await fs.writeFile(path.join(target, 'src', 'e.txt'), 'theirs\n')

      const { outcome, targetWorkspace } = await handOff()

      expect(outcome).toMatchObject({
        effect: 'rejected',
        code: 'workspace_target_transfer_failed',
        message: 'Target Workspace became dirty before the handoff state was applied.',
      })
      expect(seen.rollbacks).toBe(0)
      expect(targetWorkspace).toEqual(UNTOUCHED)
      await expect(statusOf(target)).resolves.toBe('M src/e.txt')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'does not roll back a target when the source changed after the handoff was admitted',
    async () => {
      seen.beforeTheSourceIsReadAgain = () =>
        fs.writeFile(path.join(repository, 'src', 'e.txt'), 'edited again\n')

      const { outcome, targetWorkspace } = await handOff()

      expect(outcome).toMatchObject({
        effect: 'rejected',
        code: 'workspace_target_transfer_failed',
        message: 'Source Workspace changed after handoff admission.',
      })
      expect(seen.rollbacks).toBe(0)
      expect(targetWorkspace).toEqual(UNTOUCHED)
      await expect(statusOf(target)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'still rolls back a target the apply had written into',
    async () => {
      seen.failAfterTheWrites = true

      const { outcome, targetWorkspace } = await handOff()

      expect(outcome).toMatchObject({
        effect: 'rejected',
        code: 'workspace_target_transfer_failed',
        message: 'The apply was stopped after its writes.',
      })
      expect(seen.rollbacks).toBe(1)
      expect(targetWorkspace).toEqual(UNTOUCHED)
      await expect(statusOf(target)).resolves.toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
