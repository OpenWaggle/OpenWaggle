import {
  GIT_LOCAL_MUTATION_CHILD_LIMIT_MS,
  gitMutationChildBound,
  gitMutationStopMessage,
  runBoundedGitMutation,
} from '../../services/git/git-mutation-bounds'
import { runWithGitMutationLock } from '../../services/git/mutation-lock'
import { STOPPED } from './workspace-handoff-submodule-carry'

/**
 * Runs what a handoff writes into a checkout as every other Git mutation of the repository runs
 * (ADR 0079): alone, under the repository's mutation lock, so a commit, a revert or a worktree
 * change of the same repository waits for it and it waits for them, and with each Git child
 * stopped at the limit of a local mutation. A refusal whose Git was stopped says so.
 *
 * The lock is not one a holder can take again: nothing called from `mutate` may take it.
 */
export function asGitMutation<Result>(workingPath: string, mutate: () => Promise<Result>) {
  return runWithGitMutationLock(workingPath, async () => {
    // A caller that already runs under a mutation's limit keeps its own.
    if (gitMutationChildBound(undefined) !== undefined) return mutate()
    const { value, stopped } = await runBoundedGitMutation(GIT_LOCAL_MUTATION_CHILD_LIMIT_MS, () =>
      mutate().then(
        (result) => ({ result, failure: null }),
        (error: unknown) => ({
          result: null,
          failure: error instanceof Error ? error : new Error(String(error)),
        }),
      ),
    )
    if (value.failure === null) return value.result
    if (stopped === null) throw value.failure
    const why =
      stopped === 'limit'
        ? STOPPED
        : gitMutationStopMessage(stopped, GIT_LOCAL_MUTATION_CHILD_LIMIT_MS)
    throw new Error(`${value.failure.message}\n${why}`, { cause: value.failure })
  })
}
