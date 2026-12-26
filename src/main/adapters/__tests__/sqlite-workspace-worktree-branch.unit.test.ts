import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { startedWorktreeSession } from '../sqlite-workspace-worktree-branch'
import { makeSessionLifecycleTestLayer } from './sqlite-session-lifecycle-test-support'

/* The Session Work on this already started for a request (#743): found again, not made twice. */

const PROJECT = '/project'
const BRANCHES = ['feature', 'pr-7-feature']
const KEY = 'github:github.com/o/r#8'

describe('the Session Work on this already started', () => {
  let root = ''

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-work-on-started-'))
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  // change-request-work-on.ts looked nothing up, so each call made a new Session.
  it('is the unarchived Session of the project whose managed worktree is on the branch', async () => {
    const layer = makeSessionLifecycleTestLayer(path.join(root, 'started.sqlite'))
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const [member] = yield* sql<{ readonly session_id: string }>`
          SELECT session_id FROM session_workspace_bindings WHERE workspace_id = 'workspace-parent'
        `
        yield* sql`UPDATE sessions SET project_path = ${PROJECT}`
        yield* sql`
          UPDATE workspace_resources
          SET kind = ${'managed-worktree'}, lifecycle_state = ${'pending'},
            worktree_branch = ${'feature'}
          WHERE id = ${'workspace-parent'}
        `
        const find = (input: { readonly projectPath: string; readonly branches: string[] }) =>
          startedWorktreeSession(sql, {
            requestKey: 'github:github.com/o/r#7',
            linkedBranches: [],
            ...input,
          })
        const found = yield* find({ projectPath: PROJECT, branches: BRANCHES })
        const otherBranch = yield* find({ projectPath: PROJECT, branches: ['main'] })
        const otherProject = yield* find({ projectPath: '/elsewhere', branches: BRANCHES })
        yield* sql`UPDATE sessions SET archived = 1`
        const archived = yield* find({ projectPath: PROJECT, branches: BRANCHES })
        return { member: member?.session_id, found, otherBranch, otherProject, archived }
      }).pipe(Effect.provide(layer)),
    )

    expect(result.member).toEqual(expect.any(String))
    expect(result).toEqual({
      member: result.member,
      found: { sessionId: result.member, branch: 'feature' },
      otherBranch: null,
      otherProject: null,
      archived: null,
    })
  })

  // sqlite-workspace-worktree-branch.ts matched any Session on a branch the request may be on.
  it('takes a linked-only branch from a Session that links the request, not from another', async () => {
    const layer = makeSessionLifecycleTestLayer(path.join(root, 'linked.sqlite'))
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const [member] = yield* sql<{ readonly session_id: string }>`
          SELECT session_id FROM session_workspace_bindings WHERE workspace_id = 'workspace-parent'
        `
        yield* sql`UPDATE sessions SET project_path = ${PROJECT}`
        yield* sql`
          UPDATE workspace_resources
          SET kind = ${'managed-worktree'}, lifecycle_state = ${'ready'}, worktree_branch = ${'patch'}
          WHERE id = ${'workspace-parent'}
        `
        const find = () =>
          startedWorktreeSession(sql, {
            requestKey: KEY,
            projectPath: PROJECT,
            branches: ['pr-8-patch'],
            linkedBranches: ['patch'],
          })
        const unlinked = yield* find()
        yield* sql`
          INSERT INTO session_change_request_links (session_id, request_key, url, source, linked_at)
          VALUES (${member?.session_id ?? ''}, ${KEY}, ${'https://github.com/o/r/pull/8'},
            ${'person'}, ${1})
        `
        const linked = yield* find()
        yield* sql`
          UPDATE workspace_resources SET lifecycle_state = ${'pending'}, worktree_branch = NULL
          WHERE id = ${'workspace-parent'}
        `
        const unnamed = yield* find()
        return { member: member?.session_id, unlinked, linked, unnamed }
      }).pipe(Effect.provide(layer)),
    )

    expect(result.unlinked).toBeNull()
    expect(result.linked).toEqual({ sessionId: result.member, branch: 'patch' })
    // A pending worktree whose naming failed, found by its link (#743 review 2a).
    expect(result.unnamed).toEqual({ sessionId: result.member, branch: null })
  })
})
