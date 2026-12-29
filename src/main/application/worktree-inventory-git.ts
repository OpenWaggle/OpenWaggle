import type { Settings } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import { platformPath } from '../platform/platform-services'
import * as Semaphore from 'effect/Semaphore'
import {
  type WorktreeFacts,
  worktreeInUse,
} from '../domain/worktree-inventory/worktree-classification'
import { GitWorktreeService } from '../ports/git-worktree-service'

/**
 * Worktrees whose submodules are checked at once. Each check reads up to four submodules at a
 * time with up to three Git processes each, so a listing starts at most 24 of them for its
 * submodules, beside the two counts it reads for each of six worktrees at a time.
 */
const SUBMODULE_CHECK_CONCURRENCY = 2

/** The permits one listing shares among its submodule checks. */
export function submoduleCheckPermits(concurrency = SUBMODULE_CHECK_CONCURRENCY) {
  return Semaphore.make(concurrency)
}

/** The uncommitted changes and the commits on no remote that the list shows for a worktree. */
export function readGitState(worktreePath: string) {
  return Effect.gen(function* () {
    const gitWorktrees = yield* GitWorktreeService
    const [uncommittedChangeCount, unpublishedCommitCount] = yield* Effect.all(
      [
        gitWorktrees.countUncommittedChanges(worktreePath),
        gitWorktrees.countUnpublishedCommits(worktreePath),
      ],
      { concurrency: 'unbounded' },
    )
    return { uncommittedChangeCount, unpublishedCommitCount }
  })
}

/**
 * Why Remove would refuse the worktree for its submodules, from the check removal runs, so the
 * list never calls a worktree safe that Remove then refuses, and names the submodule whose work
 * it is, beside the worktree's own changes when it has some. Asked only when Git could read the
 * worktree and nothing runs in it: the check's `git status` in each submodule may refresh an
 * index a Run or a terminal is writing. A worktree without a submodule costs four Git processes,
 * for its index, its Git directory, the project's worktrees and its ignored folders, and a `.git`
 * lookup in each folder its index tracks files in.
 */
export function readSubmoduleRefusal(
  worktreePath: string,
  facts: Pick<WorktreeFacts, 'sessions' | 'blockers' | 'uncommittedChangeCount'>,
  permits: Semaphore.Semaphore,
) {
  if (facts.uncommittedChangeCount === null || worktreeInUse(facts)) return Effect.succeed(null)
  return GitWorktreeService.pipe(
    Effect.flatMap((gitWorktrees) =>
      permits.withPermits(1)(gitWorktrees.checkSubmoduleRemoval(worktreePath)),
    ),
  )
}

export function knownProjectPaths(settings: Settings, managedProjects: readonly string[]) {
  const path = platformPath()
  const raw = [
    ...(settings.projectPath ? [settings.projectPath] : []),
    ...settings.recentProjects,
    ...Object.keys(settings.projectDisplayNames),
    ...managedProjects,
  ]
  return [...new Set(raw.map((candidate) => path.resolve(candidate)))]
}
