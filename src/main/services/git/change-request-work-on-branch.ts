import * as Effect from 'effect/Effect'
import { isGitRepository, runGit } from '../../adapters/git/run-git'
import { branchWorktreeHolder } from '../../adapters/git/worktree-git'
import { isSameFolder } from '../../adapters/git/worktree-failures'
import {
  type ChangeRequestHeadInput,
  commitOf,
  type FetchedChangeRequestHead,
  fetchChangeRequestHead,
  isAncestor,
  refusedWorkOn,
  validBranchName,
} from './change-request-work-on-head'
import {
  boundGitMutation,
  GIT_LOCAL_MUTATION_CHILD_LIMIT_MS,
  GIT_LOCAL_MUTATION_WAIT_LIMIT_MS,
} from './git-mutation-bounds'
import { withGitMutationLock } from './mutation-lock'

/*
 * "Work on this" (issue #702 story 44), its local half: the branch a new Session's managed
 * worktree is born on. The project's own checkout is never touched: the branch is made or moved
 * with refs alone, and the worktree comes with the Session's first Run.
 *
 * - The remote's own request: a local branch named as the head's branch, tracking it on the
 *   remote, so a push updates the request.
 * - A fork's request: `pr-<number>-<head>` (`mr-` on GitLab), tracking nothing, since the remote
 *   has no branch a push would update the request through.
 */

export interface ChangeRequestBranchInput extends ChangeRequestHeadInput {
  readonly number: number
  /** `pr` or `mr`, the prefix of a fork's local branch. */
  readonly forkPrefix: string
}

export interface PreparedChangeRequestBranch {
  readonly ok: true
  readonly branch: string
  /** What the worktree starts from when its branch is gone by the first Run. */
  readonly baseRef: string
  readonly pushesToRequest: boolean
  /** The upstream an existing branch already had, kept in place of the request's; else null. */
  readonly keptUpstream: string | null
}

/** Whether the project's folder is there and is a Git repository. */
export function projectIsRepository(projectPath: string) {
  return isGitRepository(projectPath)
}

async function checkedOutRefusal(projectPath: string, branch: string, holder: string) {
  if (await isSameFolder(holder, projectPath)) {
    return refusedWorkOn(
      'branch-checked-out',
      `The project's own folder has the branch ${branch} checked out. Switch that folder to another branch first, so the new Session can have the branch in its own worktree.`,
    )
  }
  return refusedWorkOn(
    'branch-checked-out',
    `The branch ${branch} is checked out in ${holder}. Check out the branch in its own folder, or remove the other worktree first.`,
  )
}

/**
 * A local branch the head does not contain. On the request's own branch the person may have
 * commits to push. A fork's branch is one OpenWaggle named (`pr-<n>-<head>`) and pushes nowhere,
 * so its usual cause is a head that was force-pushed or rebased since.
 */
function divergedRefusal(input: ChangeRequestBranchInput, branch: string) {
  return refusedWorkOn(
    'branch-diverged',
    branch === input.headRef
      ? `Your local branch ${branch} has commits the ${input.noun}'s head does not have. Push them, or rename your branch, then try again. If the head was force-pushed or rebased, delete or rename your branch instead.`
      : `Your local branch ${branch} has commits the ${input.noun}'s head does not have, usually because the head was force-pushed or rebased since you last worked on it. Delete or rename ${branch}, then choose Work on this again.`,
  )
}

/** Moves an existing branch forward to `target`, or refuses when it is used or has diverged. */
async function moveExistingBranch(
  input: ChangeRequestBranchInput,
  branch: string,
  current: string,
  target: string,
) {
  const holder = await branchWorktreeHolder(input.projectPath, branch)
  if (holder !== null) return checkedOutRefusal(input.projectPath, branch, holder)
  if (current === target) return null
  if (!(await isAncestor(input.projectPath, current, target))) return divergedRefusal(input, branch)
  const moved = await runGit(input.projectPath, [
    'update-ref',
    '-m',
    `openwaggle: work on ${input.url}`,
    `refs/heads/${branch}`,
    target,
    current,
  ])
  return moved.code === 0 ? null : divergedRefusal(input, branch)
}

/** The upstream a local branch tracks (`origin/main`), or null when it has none or is new. */
export async function upstreamOf(projectPath: string, branch: string) {
  const result = await runGit(projectPath, [
    'rev-parse',
    '--abbrev-ref',
    '--symbolic-full-name',
    `${branch}@{upstream}`,
  ])
  const upstream = result.stdout.trim()
  return result.code === 0 && upstream !== '' ? upstream : null
}

async function setBranch(input: ChangeRequestBranchInput, branch: string, target: string) {
  const current = await commitOf(input.projectPath, `refs/heads/${branch}`)
  if (current !== null) return moveExistingBranch(input, branch, current, target)
  const made = await runGit(input.projectPath, ['branch', '--no-track', branch, target])
  if (made.code === 0) return null
  return refusedWorkOn(
    'unsupported',
    `Could not make the branch ${branch}: ${made.stderr.trim() || 'Git refused it'}.`,
  )
}

async function prepareUnderLock(input: ChangeRequestBranchInput, head: FetchedChangeRequestHead) {
  const sameRepository = head.trackingRef !== null
  const branch = sameRepository
    ? input.headRef
    : `${input.forkPrefix}-${input.number}-${input.headRef}`
  if (!(await validBranchName(input.projectPath, branch))) {
    return refusedWorkOn(
      'unsupported',
      `The ${input.noun}'s branch ${input.headRef} is not a name Git accepts here.`,
    )
  }
  const targetRef = head.trackingRef ?? head.headRef
  // Two reads of the repository, so they run at once; neither changes it.
  const [targetCommit, upstreamBefore] = await Promise.all([
    commitOf(input.projectPath, targetRef),
    upstreamOf(input.projectPath, branch),
  ])
  const target = targetCommit ?? head.headCommit
  const refused = await setBranch(input, branch, target)
  if (refused !== null) return refused
  const requestUpstream = `${input.remoteName}/${input.headRef}`
  const keptUpstream =
    sameRepository && upstreamBefore !== null && upstreamBefore !== requestUpstream
      ? upstreamBefore
      : null
  if (sameRepository && keptUpstream === null) {
    const tracked = await runGit(input.projectPath, [
      'branch',
      `--set-upstream-to=${input.remoteName}/${input.headRef}`,
      branch,
    ])
    if (tracked.code !== 0) {
      return refusedWorkOn(
        'unsupported',
        `Could not make ${branch} track ${input.remoteName}/${input.headRef}: ${tracked.stderr.trim()}`,
      )
    }
  }
  const prepared: PreparedChangeRequestBranch = {
    ok: true,
    branch,
    baseRef: sameRepository ? requestUpstream : head.headRef,
    pushesToRequest: sameRepository && keptUpstream === null,
    keptUpstream,
  }
  return prepared
}

/**
 * Fetches the request's head and makes or moves the local branch the Session's worktree will be
 * born on, under the repository's mutation lock. Refuses a branch another worktree (or the
 * project's own folder) has checked out, and one with commits the head lacks. A lock another
 * OpenWaggle process keeps past the wait is refused as `repository-busy`, with the sentence that
 * names that process; a Git child stopped at its limit or by a stopping Host is a refusal too,
 * whose message `boundGitMutation` says.
 */
export function prepareChangeRequestBranch(input: ChangeRequestBranchInput) {
  return Effect.gen(function* () {
    const head = yield* Effect.promise(() => fetchChangeRequestHead(input))
    if (!head.ok) return head
    return yield* withGitMutationLock(
      input.projectPath,
      Effect.promise(() =>
        boundGitMutation(GIT_LOCAL_MUTATION_CHILD_LIMIT_MS, () => prepareUnderLock(input, head)),
      ),
      {
        waitLimitMs: GIT_LOCAL_MUTATION_WAIT_LIMIT_MS,
        refused: (sentence) => refusedWorkOn('repository-busy', sentence),
      },
    )
  })
}
