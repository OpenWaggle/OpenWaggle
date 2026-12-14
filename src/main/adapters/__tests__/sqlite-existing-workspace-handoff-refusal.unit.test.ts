import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import { SESSION_CONTROL_CONTRACT_VERSION } from '@shared/types/session-control'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { organizeSession } from '../../application/session-organization-service'
import {
  type PreparedWorkspaceHandoff,
  SessionWorkspaceHandoffPreparationError,
} from '../../ports/session-workspace-handoff-service'
import { makeSessionControlTestLayer } from './sqlite-session-control-test-layer'

const REQUEST = {
  contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
  requestId: 'refused-request',
  idempotencyKey: 'refused-key',
  command: {
    operation: 'handoff',
    sessionId: 'session-target',
    workspace: { mode: 'existing', workspaceId: 'workspace-existing' },
  },
} as const

const PREPARED = {
  transfer: 'deferred-existing',
  workspaceId: 'workspace-existing',
  projectPath: '/project',
  sourceWorkingPath: '/project',
  workingPath: '/project-existing',
  sourceHead: 'source-head',
  snapshotRef: 'refs/openwaggle/test-source',
  targetSnapshotRef: 'refs/openwaggle/test-source-target',
} satisfies PreparedWorkspaceHandoff

/*
 * A transfer to an existing Workspace that fails was always reported as
 * `workspace_target_transfer_failed`, an internal failure. A submodule the handoff cannot carry
 * is a state the person can change, so its refusal keeps the code the handoff service gave it.
 */
describe('a handoff to an existing Workspace refused for a submodule', () => {
  let temporaryRoot = ''

  beforeEach(async () => {
    temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-existing-refusal-'))
  })
  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  it('is rejected with the submodule refusal code, and its target is released', async () => {
    const events: string[] = []
    const layer = makeSessionControlTestLayer(path.join(temporaryRoot, 'refused.sqlite'), {
      prepare: () => Effect.succeed(PREPARED),
      apply: () =>
        Effect.fail(
          new SessionWorkspaceHandoffPreparationError({
            code: 'workspace_submodule_refused',
            cause: new Error('Submodule lib has uncommitted changes of its own.'),
          }),
        ),
      rollback: () => Effect.sync(() => events.push('rollback')),
      complete: () => Effect.sync(() => events.push('release')),
    })

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`
          INSERT INTO workspace_resources (
            id, project_path, kind, working_path, lifecycle_state,
            worktree_branch, worktree_base_ref, worktree_start_from_origin, created_at, updated_at
          ) VALUES (
            ${'workspace-existing'}, ${'/project'}, ${'managed-worktree'}, ${'/project-existing'},
            ${'ready'}, ${'ow/existing'}, ${'source-head'}, ${0}, ${1000}, ${1000}
          )
        `
        const response = yield* organizeSession({ callerId: 'local-user', request: REQUEST })
        const rows = yield* sql<{ readonly lifecycle_state: string }>`
          SELECT lifecycle_state FROM workspace_resources WHERE id = ${'workspace-existing'}
        `
        return { response, target: rows[0] }
      }).pipe(Effect.provide(layer)),
    )

    expect(result.response.outcome).toMatchObject({
      effect: 'rejected',
      code: 'workspace_submodule_refused',
      kind: 'conflict',
    })
    expect(events).toEqual(['rollback', 'release'])
    expect(result.target).toEqual({ lifecycle_state: 'ready' })
  })
})
