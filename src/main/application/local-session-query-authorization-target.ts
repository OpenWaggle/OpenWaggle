import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import * as Effect from 'effect/Effect'
import { SessionAuthorizationTargetRepository } from '../ports/session-authorization-target-repository'
import {
  projectAuthorizationTarget,
  sessionAuthorizationTarget,
} from './local-session-derived-authority'
import { resolveWorktreeActionProject } from './worktree-action-project'

/** What a Session query reaches: a project, a Session, or a Delegation's Sessions. */
export function resolveQueryAuthorizationTarget(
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
