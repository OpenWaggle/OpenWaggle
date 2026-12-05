import * as Effect from 'effect/Effect'
import type { SessionAuthorizationTarget } from '../ports/session-authorization-target-repository'

/**
 * The folder an export's bundled resources come from: the Session's Workspace, else its project.
 * A Chat has no project (ADR 0076) but always has its Chat folder as its Workspace.
 */
export function exportResourceRoot(target: SessionAuthorizationTarget) {
  const root = target.workingPath ?? target.projectPath
  return root === undefined
    ? Effect.fail(new Error('This Session has no folder to export resources from.'))
    : Effect.succeed(root)
}
