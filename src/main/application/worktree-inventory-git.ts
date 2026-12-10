import * as Effect from 'effect/Effect'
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
export function submoduleCheckPermits() {
  return Semaphore.make(SUBMODULE_CHECK_CONCURRENCY)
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
 * list never calls a worktree safe that Remove then refuses. Asked only when the counts show no
 * uncommitted change, which already needs a decision, and when nothing runs in it: the check's
 * `git status` may refresh an index a Run or a terminal is writing.
 */
export function readSubmoduleRefusal(
  worktreePath: string,
  facts: Pick<WorktreeFacts, 'sessions' | 'blockers' | 'uncommittedChangeCount'>,
  permits: Semaphore.Semaphore,
) {
  if (facts.uncommittedChangeCount !== 0 || worktreeInUse(facts)) return Effect.succeed(null)
  return GitWorktreeService.pipe(
    Effect.flatMap((gitWorktrees) =>
      permits.withPermits(1)(gitWorktrees.checkSubmoduleRemoval(worktreePath)),
    ),
  )
}
