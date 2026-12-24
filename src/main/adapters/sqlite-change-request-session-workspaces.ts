import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as SqlClient from 'effect/sql/SqlClient'
import { ChangeRequestSessionWorkspaces } from '../ports/change-request-session-workspaces'
import { runGit } from './git/run-git'
import { sessionsLinking } from './sqlite-change-request-linking-sessions'
import { repositoryError } from './sqlite-change-request-watch-rows'
import { nameWorktreeBranch, startedWorktreeSession } from './sqlite-workspace-worktree-branch'

/*
 * `ChangeRequestSessionWorkspaces` over the Host's database and Git. The pull request tools'
 * module binds it to the page's channels (pull-request-tools-page-channels.ts).
 */

/** A local read; it never reaches a remote, so a short bound only guards a wedged Git. */
const BRANCH_READ_TIMEOUT_MS = 5_000

/** The branch a folder has checked out, or null when it has none (detached, missing, not Git). */
export async function readCheckoutBranch(folder: string) {
  try {
    const result = await runGit(folder, ['symbolic-ref', '--quiet', '--short', 'HEAD'], {
      timeoutMs: BRANCH_READ_TIMEOUT_MS,
    })
    const branch = result.stdout.trim()
    return result.code === 0 && branch !== '' ? branch : null
  } catch {
    return null
  }
}

export const SqliteChangeRequestSessionWorkspacesLive = Layer.effect(
  ChangeRequestSessionWorkspaces,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    return ChangeRequestSessionWorkspaces.of({
      linking: (keys) =>
        sessionsLinking(sql, keys).pipe(
          Effect.mapError(repositoryError('change-request-linking-sessions')),
        ),
      checkoutBranch: readCheckoutBranch,
      nameWorktreeBranch: (input) =>
        nameWorktreeBranch(sql, input).pipe(
          Effect.mapError(repositoryError('name-worktree-branch')),
        ),
      startedWorktreeSession: (input) =>
        startedWorktreeSession(sql, input).pipe(
          Effect.map((found) =>
            found === null ? null : { sessionId: SessionId(found.sessionId), branch: found.branch },
          ),
          Effect.mapError(repositoryError('started-worktree-session')),
        ),
    })
  }),
)
