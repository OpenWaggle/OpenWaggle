import type { WorktreeInventoryEntry } from '@shared/types/worktree-inventory'
import * as Effect from 'effect/Effect'
import { SessionWorkspaceResourceRepository } from '../ports/session-workspace-resource-repository'

/**
 * Whether a worktree belongs to the project the caller was authorized for. Two projects can share
 * one repository (a project inside another's checkout, or a project that is a worktree of
 * another), and `git worktree list` gives both the same worktrees. A worktree belongs to the
 * project of every Session in it, or, with none, to the project the inventory lists it from. A
 * Session whose project is unknown keeps the worktree out.
 */
export function projectScopeOf(projectPath: string, canonical: (path: string) => Promise<string>) {
  return Effect.gen(function* () {
    const occupants = yield* (yield* SessionWorkspaceResourceRepository).listWorkspaceOccupants()
    const sessionProjects = new Map(
      occupants.map((occupant) => [occupant.sessionId, occupant.sessionProjectPath]),
    )
    const project = yield* Effect.promise(() => canonical(projectPath))
    return (entry: WorktreeInventoryEntry) =>
      Effect.gen(function* () {
        const owners =
          entry.sessions.length === 0
            ? [entry.projectPath]
            : entry.sessions.map((session) => sessionProjects.get(session.sessionId) ?? null)
        for (const owner of owners) {
          if (owner === null || (yield* Effect.promise(() => canonical(owner))) !== project) {
            return false
          }
        }
        return true
      })
  })
}

/** Whether a problem names `projectPath` itself, not a path that only starts the same way. */
export function namesProject(problem: string, projectPath: string) {
  let at = problem.indexOf(projectPath)
  while (at !== -1) {
    const next = problem.charAt(at + projectPath.length)
    if (next === '' || !/[\w.-]/u.test(next)) return true
    at = problem.indexOf(projectPath, at + 1)
  }
  return false
}
