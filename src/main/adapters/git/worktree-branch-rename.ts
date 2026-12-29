import { createLogger } from '../../logger'
import {
  GIT_LOCAL_MUTATION_CHILD_LIMIT_MS,
  GIT_LOCAL_MUTATION_WAIT_LIMIT_MS,
  runBoundedGitMutation,
} from '../../services/git/git-mutation-bounds'
import { runWithGitMutationLock } from '../../services/git/mutation-lock'
import { runGit } from './run-git'

const logger = createLogger('worktree-branch-rename')
const FIRST_COLLISION_SUFFIX = 2
const MAX_NUMERIC_COLLISION_ATTEMPTS = 9

async function refExists(worktreePath: string, branchName: string) {
  const result = await runGit(worktreePath, [
    'show-ref',
    '--verify',
    '--quiet',
    `refs/heads/${branchName}`,
  ])
  return result.code === 0
}

function collisionCandidates(desiredBranch: string, fallbackSuffix: string) {
  const candidates = [desiredBranch]
  for (let index = FIRST_COLLISION_SUFFIX; index <= MAX_NUMERIC_COLLISION_ATTEMPTS; index += 1) {
    candidates.push(`${desiredBranch}-${String(index)}`)
  }
  if (fallbackSuffix) candidates.push(`${desiredBranch}-${fallbackSuffix}`)
  return candidates
}

/**
 * Renames a newly created worktree's temporary branch to `desiredBranch` inside `worktreePath`,
 * appending `-2`..`-9` or `-${fallbackSuffix}` if a branch with that name already exists.
 * Never throws: returns `currentBranch` if renaming fails so worktree birth still succeeds.
 */
export async function renameWorktreeBranchSafely(input: {
  readonly primaryPath: string
  readonly worktreePath: string
  readonly currentBranch: string
  readonly desiredBranch: string
  readonly fallbackSuffix: string
}) {
  if (!input.desiredBranch || input.desiredBranch === input.currentBranch) {
    return input.currentBranch
  }
  try {
    return await runWithGitMutationLock(
      input.primaryPath,
      async () =>
        (
          await runBoundedGitMutation(GIT_LOCAL_MUTATION_CHILD_LIMIT_MS, async () => {
            for (const candidate of collisionCandidates(
              input.desiredBranch,
              input.fallbackSuffix,
            )) {
              if (candidate === input.currentBranch) return input.currentBranch
              if (await refExists(input.worktreePath, candidate)) continue
              const renamed = await runGit(input.worktreePath, [
                'branch',
                '-m',
                '--',
                input.currentBranch,
                candidate,
              ])
              if (renamed.code === 0) return candidate
            }
            return input.currentBranch
          })
        ).value,
      { waitLimitMs: GIT_LOCAL_MUTATION_WAIT_LIMIT_MS },
    )
  } catch (error) {
    logger.warn('Could not rename worktree branch; keeping initial branch', {
      worktreePath: input.worktreePath,
      currentBranch: input.currentBranch,
      desiredBranch: input.desiredBranch,
      error: error instanceof Error ? error.message : String(error),
    })
    return input.currentBranch
  }
}
