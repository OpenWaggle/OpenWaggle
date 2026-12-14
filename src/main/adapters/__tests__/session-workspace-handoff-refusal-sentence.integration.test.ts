import fs from 'node:fs/promises'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import { SESSION_CONTROL_CONTRACT_VERSION } from '@shared/types/session-control'
import type { SessionHandoffWorkspaceSelection } from '@shared/types/session-organization'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { organizeSession } from '../../application/session-organization-service'
import { GitSessionWorkspaceHandoffServiceLive } from '../git-session-workspace-handoff-service'
import { makeSessionControlTestLayer } from './sqlite-session-control-test-layer'
import {
  addSubmodule,
  commitInSubmodule,
  createHandoffRepository,
  git,
  gitAsTester,
  REAL_GIT_TEST_TIMEOUT_MS,
} from './workspace-handoff-git.test-support'

const FROM_A_FOLDER = ['-c', 'protocol.file.allow=always']
const SESSION = 'session-refused'
const TARGET_WORKSPACE = 'workspace-existing'

/*
 * A refused handoff reached the person as its code alone ("Session handoff was rejected:
 * workspace_submodule_refused"): the sentence that names the submodule and says what to do went
 * only to the Host log. The rejected outcome now carries it, on the capture path and on the
 * transfer to an existing Workspace, and a replay returns it too. Real Git and real SQLite.
 */
describe('a refused Workspace handoff', () => {
  let temporaryRoot = ''
  let repository = ''
  let folder = ''
  let target = ''

  beforeEach(async () => {
    ;({ temporaryRoot, repository } = await createHandoffRepository())
    ;({ folder } = await addSubmodule({ temporaryRoot, repository }))
    target = path.join(temporaryRoot, 'existing')
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  /** A Session that ran in the repository's own checkout, so it has work to carry. */
  function insertSessionThatRan(sql: SqlClient.SqlClient) {
    return Effect.gen(function* () {
      yield* sql`INSERT INTO sessions (id, project_path) VALUES (${SESSION}, ${repository})`
      yield* sql`
        INSERT INTO workspace_resources (
          id, project_path, kind, working_path, lifecycle_state,
          worktree_start_from_origin, created_at, updated_at
        ) VALUES (
          ${'workspace-source'}, ${repository}, ${'local'}, ${repository}, ${'ready'},
          ${0}, ${1000}, ${1000}
        )
      `
      yield* sql`
        INSERT INTO session_workspace_bindings (session_id, workspace_id, bound_at)
        VALUES (${SESSION}, ${'workspace-source'}, ${1000})
      `
      yield* sql`
        INSERT INTO session_runs (id, session_id, status, created_at, updated_at)
        VALUES (${'run-refused'}, ${SESSION}, ${'completed'}, ${1000}, ${1000})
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

  /** The person's other checkout of the repository, as a ready Workspace of the project. */
  function existingWorkspace(sql: SqlClient.SqlClient) {
    return sql`
      INSERT INTO workspace_resources (
        id, project_path, kind, working_path, lifecycle_state,
        worktree_branch, worktree_start_from_origin, created_at, updated_at
      ) VALUES (
        ${TARGET_WORKSPACE}, ${repository}, ${'managed-worktree'}, ${target}, ${'ready'},
        ${'existing'}, ${0}, ${1000}, ${1000}
      )
    `
  }

  /** Hands the Session off twice with one idempotency key: the request and its replay. */
  async function handOffTwice(
    workspace: SessionHandoffWorkspaceSelection,
    setUp: (sql: SqlClient.SqlClient) => Effect.Effect<unknown, unknown>,
  ) {
    const layer = makeSessionControlTestLayer(
      path.join(temporaryRoot, 'refused.sqlite'),
      undefined,
      GitSessionWorkspaceHandoffServiceLive,
    )
    const request = {
      contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
      requestId: 'refused-request',
      idempotencyKey: 'refused-key',
      command: { operation: 'handoff', sessionId: SESSION, workspace },
    } as const
    return Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* insertSessionThatRan(sql)
        yield* setUp(sql)
        const first = yield* organizeSession({ callerId: 'local-user', request })
        const replay = yield* organizeSession({ callerId: 'local-user', request })
        return { first, replay }
      }).pipe(Effect.provide(layer)),
    )
  }

  it(
    'says at capture which submodule it cannot carry and what to do',
    async () => {
      const deep = path.join(temporaryRoot, 'deep-origin')
      await git(temporaryRoot, ['init', '-b', 'main', deep])
      await fs.writeFile(path.join(deep, 'deep.txt'), 'one\n')
      await git(deep, ['add', '.'])
      await gitAsTester(deep, ['commit', '-m', 'one'])
      await git(folder, [...FROM_A_FOLDER, 'submodule', 'add', deep, 'deep'])
      await gitAsTester(folder, ['commit', '-m', 'add deep'])
      await git(repository, ['commit', '--all', '-m', 'move lib'])
      await fs.writeFile(path.join(folder, 'deep', 'deep.txt'), 'edited\n')

      const { first, replay } = await handOffTwice({ mode: 'new-worktree' }, () => Effect.void)

      const refusal = {
        effect: 'rejected',
        code: 'workspace_submodule_refused',
        kind: 'conflict',
        message:
          'Submodule lib in the source Workspace (the current checkout) has a submodule of its own, lib/deep, with changes or at another commit. A handoff carries submodules one level deep: commit or discard the changes in lib/deep there first.',
      }
      expect(first.outcome).toMatchObject(refusal)
      expect(replay).toMatchObject({ replayed: true, outcome: refusal })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'says which submodule of an existing Workspace stops the transfer',
    async () => {
      await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
      await git(target, [...FROM_A_FOLDER, 'submodule', 'update', '--init'])
      await fs.writeFile(path.join(target, 'lib', 'mine.txt'), 'mine\n')
      await commitInSubmodule(folder, 'two\n')

      const { first, replay } = await handOffTwice(
        { mode: 'existing', workspaceId: TARGET_WORKSPACE },
        existingWorkspace,
      )

      const refusal = {
        effect: 'rejected',
        code: 'workspace_submodule_refused',
        message:
          'Submodule lib has uncommitted changes of its own in the target Workspace (the worktree of branch existing). Commit or discard them there first.',
      }
      expect(first.outcome).toMatchObject(refusal)
      expect(replay).toMatchObject({ replayed: true, outcome: refusal })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  // QA round 20: a target with changes from the start was said to have "become dirty".
  it(
    'says that an existing Workspace with changes of its own cannot take the transfer',
    async () => {
      await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
      await fs.writeFile(path.join(target, 'src', 'e.txt'), 'theirs\n')
      await fs.writeFile(path.join(repository, 'src', 'e.txt'), 'ours\n')

      const { first } = await handOffTwice(
        { mode: 'existing', workspaceId: TARGET_WORKSPACE },
        existingWorkspace,
      )

      expect(first.outcome).toMatchObject({
        effect: 'rejected',
        code: 'workspace_target_transfer_failed',
        message:
          'The target Workspace (the worktree of branch existing) has changes of its own. Commit or discard them there first.',
      })
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
