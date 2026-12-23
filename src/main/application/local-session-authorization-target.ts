import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import { isChatLifecycleCommand } from '@shared/types/session-lifecycle'
import * as Effect from 'effect/Effect'
import { SessionAuthorizationTargetRepository } from '../ports/session-authorization-target-repository'
import { projectAuthorizationTarget } from './local-session-derived-authority'
import { resolveQueryAuthorizationTarget } from './local-session-query-authorization-target'
import { resolveWorktreeActionProject } from './worktree-action-project'

type TargetedLocalSessionCommandPayload = Extract<
  LocalSessionCommandPayload,
  {
    contract: 'local-access-v1' | 'session-query-v2' | 'session-control-v2' | 'session-lifecycle-v2'
  }
>

/** What a Session command reaches, for its caller's scope: a project or a Session. */
export function resolveAuthorizationTarget(payload: TargetedLocalSessionCommandPayload) {
  if (payload.contract === 'local-access-v1') return Effect.succeed({})
  if (payload.contract === 'session-query-v2') return resolveQueryAuthorizationTarget(payload)
  return Effect.gen(function* () {
    const repository = yield* SessionAuthorizationTargetRepository
    if (payload.contract === 'session-control-v2') {
      const command = payload.request.command
      // A worktree removal names no Session: it is authorized against the worktree's project.
      if (command.operation === 'worktree-remove') {
        return projectAuthorizationTarget(yield* resolveWorktreeActionProject(command))
      }
      return yield* repository.resolve(command.sessionId)
    }
    if (payload.request.command.operation === 'fork') {
      return yield* repository.resolve(payload.request.command.sourceSessionId)
    }
    if (payload.request.command.operation === 'spawn') {
      return yield* repository.resolve(payload.request.command.parentSessionId)
    }
    const command = payload.request.command
    return projectAuthorizationTarget(
      isChatLifecycleCommand(command) ? undefined : command.projectPath,
    )
  })
}
