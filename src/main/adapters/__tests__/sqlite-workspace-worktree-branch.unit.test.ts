import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SessionId } from '@shared/types/brand'
import { sessionWorktreeBranchForId } from '@shared/utils/worktree'
import { fromPartial } from '@total-typescript/shoehorn'
import { SessionLifecycleRepository } from '../../ports/session-lifecycle-repository'
import { prepareLifecycleWorkspacePlan } from '../session-lifecycle-workspace-plan'
import { nameWorktreeBranch, startedWorktreeSession } from '../sqlite-workspace-worktree-branch'
import {
  makeSessionLifecycleTestLayer,
  rootLifecycleInput,
} from './sqlite-session-lifecycle-test-support'

/* The Session Work on this already started for a request (#743): found again, not made twice. */

const PROJECT = '/project'
const BRANCHES = ['feature', 'pr-7-feature']
const KEY = 'github:github.com/o/r#8'
const NEW_WORKSPACE = 'workspace-new'

/**
 * A desktop Session in a new worktree, made as `sessions:create` makes one: the Host's workspace
 * plan, then the lifecycle repository's insert.
 */
function createdInNewWorktree(sql: SqlClient.SqlClient) {
  return Effect.gen(function* () {
    const base = rootLifecycleInput('create')
    const command = {
      ...base.request.command,
      projectPath: PROJECT,
      workspace: { mode: 'new-worktree' as const, baseRef: 'main' },
    }
    const workspacePlan = yield* prepareLifecycleWorkspacePlan(
      sql,
      fromPartial({ request: { command }, identities: { workspaceId: NEW_WORKSPACE } }),
      { rootPath: PROJECT, chat: false },
      undefined,
    )
    const repository = yield* SessionLifecycleRepository
    yield* repository.execute({
      ...base,
      request: { ...base.request, command },
      workspacePlan,
    })
    return base.session.sessionId
  })
}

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
      found: { sessionId: result.member, branch: 'feature', unnamed: false },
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
        return { member: member?.session_id, unlinked, linked }
      }).pipe(Effect.provide(layer)),
    )

    expect(result.unlinked).toBeNull()
    expect(result.linked).toEqual({ sessionId: result.member, branch: 'patch', unnamed: false })
  })

  // sqlite-workspace-worktree-branch.ts:72-73 looked for `worktree_branch IS NULL`, which the Host
  // never writes: a new worktree is born on `ow/session-<workspace>` (workspace-plan.ts:262).
  it('finds a pending Session on its born name once it links the request, and names it', async () => {
    const layer = makeSessionLifecycleTestLayer(path.join(root, 'born.sqlite'))
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const sessionId = yield* createdInNewWorktree(sql)
        const find = () =>
          startedWorktreeSession(sql, {
            requestKey: KEY,
            projectPath: PROJECT,
            branches: ['pr-8-patch'],
            linkedBranches: ['patch'],
          })
        const unlinked = yield* find()
        // The person links their own Session, never run, to the request by hand.
        yield* sql`
          INSERT INTO session_change_request_links (session_id, request_key, url, source, linked_at)
          VALUES (${sessionId}, ${KEY}, ${'https://github.com/o/r/pull/8'}, ${'person'}, ${1})
        `
        const born = yield* find()
        yield* nameWorktreeBranch(sql, { sessionId: SessionId(sessionId), branch: 'pr-8-patch' })
        const named = yield* find()
        return { sessionId, unlinked, born, named }
      }).pipe(Effect.provide(layer)),
    )

    expect(result.unlinked).toBeNull()
    expect(result.born).toEqual({
      sessionId: result.sessionId,
      branch: sessionWorktreeBranchForId(NEW_WORKSPACE),
      unnamed: true,
    })
    expect(result.named).toEqual({
      sessionId: result.sessionId,
      branch: 'pr-8-patch',
      unnamed: false,
    })
  })

  // Only a pending worktree is named: one that exists keeps its branch.
  it('leaves a Session whose worktree exists on its born name alone', async () => {
    const layer = makeSessionLifecycleTestLayer(path.join(root, 'ready.sqlite'))
    const found = await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const sessionId = yield* createdInNewWorktree(sql)
        yield* sql`
          INSERT INTO session_change_request_links (session_id, request_key, url, source, linked_at)
          VALUES (${sessionId}, ${KEY}, ${'https://github.com/o/r/pull/8'}, ${'person'}, ${1})
        `
        yield* sql`
          UPDATE workspace_resources SET lifecycle_state = ${'ready'} WHERE id = ${NEW_WORKSPACE}
        `
        return yield* startedWorktreeSession(sql, {
          requestKey: KEY,
          projectPath: PROJECT,
          branches: ['pr-8-patch'],
          linkedBranches: ['patch'],
        })
      }).pipe(Effect.provide(layer)),
    )

    expect(found).toBeNull()
  })
})
