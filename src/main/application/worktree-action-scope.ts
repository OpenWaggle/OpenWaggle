import type { WorktreesListEntry } from '@shared/types/session-worktree-query'
import type { WorktreeInventoryEntry } from '@shared/types/worktree-inventory'
import * as Effect from 'effect/Effect'
import { worktreeReasons } from '../domain/worktree-inventory/worktree-classification'
import { GitWorktreeService } from '../ports/git-worktree-service'
import { SessionWorkspaceResourceRepository } from '../ports/session-workspace-resource-repository'
import { LocalSessionCommandAuthorizationError } from '../errors'
import { SessionAuthorizationTargetRepository } from '../ports/session-authorization-target-repository'
import { createCanonicalizer } from './worktree-usage'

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

/** The canonical paths of the project's linked worktrees, as Git lists them. */
export function linkedWorktreesOf(projectPath: string) {
  return Effect.gen(function* () {
    const listed = yield* (yield* GitWorktreeService).list(projectPath)
    const canonical = createCanonicalizer()
    const linked = new Map<string, string>()
    for (const worktree of listed.worktrees) {
      if (worktree.isMain) continue
      linked.set(yield* Effect.promise(() => canonical(worktree.path)), worktree.path)
    }
    return { linked, canonical }
  })
}

export function listedEntry(entry: WorktreeInventoryEntry) {
  const listed: WorktreesListEntry = {
    path: entry.path,
    branch: entry.branch,
    group: entry.group,
    attention: entry.attention,
    blockers: entry.blockers,
    reasons: worktreeReasons(entry),
    sessions: entry.sessions.map(({ sessionId, title, archived, running }) => ({
      sessionId,
      title,
      archived,
      running,
    })),
    uncommittedChangeCount: entry.uncommittedChangeCount,
    unpublishedCommitCount: entry.unpublishedCommitCount,
    ...(entry.reclaimableSpace
      ? { reclaimableBytes: entry.reclaimableSpace.reclaimableBytes }
      : {}),
  }
  return listed
}
