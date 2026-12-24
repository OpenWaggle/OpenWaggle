import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import { isChatLifecycleCommand } from '@shared/types/session-lifecycle'
import * as Effect from 'effect/Effect'
import { LocalSessionCommandAuthorizationError } from '../errors'
import { SessionAuthorizationTargetRepository } from '../ports/session-authorization-target-repository'
import {
  projectAuthorizationTarget,
  sessionAuthorizationTarget,
} from './local-session-derived-authority'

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

/** What a Session query reaches: a project, a Session, or a Delegation's Sessions. */
function resolveQueryAuthorizationTarget(
  payload: Extract<LocalSessionCommandPayload, { contract: 'session-query-v2' }>,
) {
  return Effect.gen(function* () {
    const query = payload.request.query
    if (query.operation === 'delegations-list') return projectAuthorizationTarget(query.projectPath)
    if (query.operation === 'delegations-conflicts') {
      if (!query.delegationId) return projectAuthorizationTarget(query.projectPath)
      const repository = yield* SessionAuthorizationTargetRepository
      return yield* repository.resolveDelegation(query.delegationId)
    }
    if (query.operation === 'delegations-read') {
      const repository = yield* SessionAuthorizationTargetRepository
      return yield* repository.resolveDelegation(query.delegationId)
    }
    if (query.operation === 'list' || query.operation === 'search') {
      return projectAuthorizationTarget(query.projectPath)
    }
    if (query.operation === 'worktrees-list') {
      return projectAuthorizationTarget(yield* resolveWorktreeActionProject(query))
    }
    if (query.operation === 'wait') return sessionAuthorizationTarget(query.targets[0]?.sessionId)
    const repository = yield* SessionAuthorizationTargetRepository
    return yield* repository.resolve(query.sessionId)
  })
}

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
