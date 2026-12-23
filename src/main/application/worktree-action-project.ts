import * as Effect from 'effect/Effect'
import { LocalSessionCommandAuthorizationError } from '../errors'
import { SessionAuthorizationTargetRepository } from '../ports/session-authorization-target-repository'

/**
 * The project a Hive worktree action works in: `projectPath` when the caller names one, otherwise
 * the project `workingPath` stands for (the caller's current project; a Session's managed worktree
 * stands for that Session's project). Authorization and the action read it the same way.
 */
export function resolveWorktreeActionProject(input: {
  readonly projectPath?: string
  readonly workingPath?: string
}) {
  return Effect.gen(function* () {
    if (input.projectPath !== undefined) return input.projectPath
    const repository = yield* SessionAuthorizationTargetRepository
    if (input.workingPath === undefined || !repository.resolveWorkingPathProject) {
      return yield* Effect.fail(
        new LocalSessionCommandAuthorizationError({ code: 'target_scope_denied' }),
      )
    }
    return yield* repository.resolveWorkingPathProject(input.workingPath)
  })
}
