import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSession, getSessionDetail } from '../session-details'
import { listSessions } from '../sessions/session-list'
import { runStoreEffect } from '../store-runtime'

const { state, getPathMock } = vi.hoisted(() => ({
  state: { userDataDir: '' },
  getPathMock: vi.fn(() => ''),
}))

getPathMock.mockImplementation(() => state.userDataDir)

vi.mock('electron', () => ({
  app: { getPath: getPathMock },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value, 'utf8'),
    decryptString: (value: Buffer) => value.toString('utf8'),
  },
}))

beforeEach(async () => {
  state.userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-session-worktree-branch-'))
  const { resetAppRuntimeForTests } = await import('../../runtime')
  await resetAppRuntimeForTests()
})

afterEach(async () => {
  const tmpDir = state.userDataDir
  const { resetAppRuntimeForTests } = await import('../../runtime')
  await resetAppRuntimeForTests()
  await fs.rm(tmpDir, { recursive: true, force: true })
})

// Issue #796: named pending worktrees (e.g. from "Work on this") must carry their branch to
// both the Session row (SessionSummary) and composer (SessionDetail), while auto-named born
// branches (`ow/session-<workspace>`) stay omitted so ordinary worktrees show their base ref.
describe('named worktree branch hydration', () => {
  it('hydrates worktreeBranch only for a managed worktree named off its born branch', async () => {
    const namedSession = await createSession({
      projectPath: '/repo/openwaggle',
      piSessionId: 'pi-fork-pr',
      workspaceKind: 'worktree',
    })
    const autoSession = await createSession({
      projectPath: '/repo/openwaggle',
      piSessionId: 'pi-auto-wt',
      workspaceKind: 'worktree',
    })
    await runStoreEffect(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`
          INSERT INTO workspace_resources (
            id, project_path, kind, working_path, lifecycle_state,
            worktree_branch, worktree_base_ref, created_at, updated_at
          ) VALUES (
            ${'ws-named'}, ${'/repo/openwaggle'}, ${'managed-worktree'}, ${'pending://ws-named'},
            ${'pending'}, ${'pr-8-patch'}, ${'refs/openwaggle/change-requests/8'}, ${1}, ${1}
          ), (
            ${'ws-auto'}, ${'/repo/openwaggle'}, ${'managed-worktree'}, ${'pending://ws-auto'},
            ${'pending'}, ${'ow/session-ws-auto'}, ${'main'}, ${1}, ${1}
          )
        `
        yield* sql`
          INSERT INTO session_workspace_bindings (session_id, workspace_id, bound_at)
          VALUES (${namedSession.id}, ${'ws-named'}, ${1}),
                 (${autoSession.id}, ${'ws-auto'}, ${1})
        `
      }),
    )

    const sessions = await listSessions()
    expect(sessions.find((entry) => entry.id === namedSession.id)?.worktreeBranch).toBe(
      'pr-8-patch',
    )
    expect(sessions.find((entry) => entry.id === autoSession.id)?.worktreeBranch).toBeUndefined()
    expect((await getSessionDetail(namedSession.id))?.worktreeBranch).toBe('pr-8-patch')
    expect((await getSessionDetail(autoSession.id))?.worktreeBranch).toBeUndefined()
  })
})
