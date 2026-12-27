import type { ChangeRequestCheckoutResult } from '@shared/types/git'
import { commitOf, fetchChangeRequestHead, isAncestor } from './change-request-work-on-head'
import type { GitSignIn } from './git-host-credential'
import { runGit } from '../../adapters/git/run-git'
import { branchWorktreeHolder } from '../../adapters/git/worktree-git'

/*
 * Checking a request's branch out in a Session's own folder for a provider with no CLI to do it
 * (TanStack Source), with Git alone: the head comes down by the request's numbered ref, as Work on
 * this fetches it, and the folder switches to the request's branch. The remote's own request gets
 * a local branch of the head's name tracking it; a fork's gets `pr-<number>-<head>`, tracking
 * nothing. An existing branch only moves forward; Git refuses a switch that would lose changes.
 */

export interface GitCheckoutInput {
  readonly repositoryPath: string
  readonly remoteName: string
  readonly request: {
    readonly url: string
    readonly number: number
    readonly headRef: string
    /** The head's commit as the host reports it. */
    readonly headCommit?: string | null
  }
  readonly signIn: GitSignIn
}

function refused(message: string) {
  const result: ChangeRequestCheckoutResult = { ok: false, code: 'unknown', message }
  return result
}

/** Git's refusal of `branch -f` for a branch a worktree uses (Git 2.54: "used by worktree at"). */
const USED_BY_WORKTREE = /\bused by worktree\b/u

/** The last line Git wrote, which says why it refused. */
function gitSaid(stderr: string, fallback: string) {
  return stderr.trim().split('\n').at(-1)?.trim() || fallback
}

async function currentBranch(repositoryPath: string) {
  const result = await runGit(repositoryPath, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
  return result.code === 0 ? result.stdout.trim() : null
}

/** Makes `branch` at `target` and switches to it, tracking `upstream` when there is one. */
async function switchToNewBranch(
  repositoryPath: string,
  branch: string,
  target: string,
  upstream: string | null,
) {
  const made = await runGit(repositoryPath, ['switch', '--no-track', '-c', branch, target])
  if (made.code !== 0) {
    return refused(`Could not check out ${branch}: ${gitSaid(made.stderr, 'Git refused it')}.`)
  }
  if (upstream === null) return null
  const tracked = await runGit(repositoryPath, ['branch', `--set-upstream-to=${upstream}`, branch])
  return tracked.code === 0
    ? null
    : refused(
        `Checked out ${branch}, but it could not track ${upstream}: ${gitSaid(tracked.stderr, 'Git refused it')}.`,
      )
}

/** Why `branch -f` did not move the branch: a worktree uses it, or what Git said. */
function movingRefused(branch: string, stderr: string) {
  const said = gitSaid(stderr, 'Git refused it')
  return USED_BY_WORKTREE.test(stderr)
    ? `${branch} is in use in another worktree, which may have stopped in a rebase or bisect there (${said}). Finish or abort that there, then try again.`
    : `Could not bring ${branch} up to the pull request's head: ${said}.`
}

/**
 * Moves an existing `branch` forward to `target` and switches to it. A branch that is not checked
 * out moves first, once `current` is known to be behind `target`, so a switch that fails leaves
 * the folder on the branch it was on.
 */
async function switchToExistingBranch(
  repositoryPath: string,
  branch: string,
  current: string,
  target: string,
) {
  if (!(await isAncestor(repositoryPath, current, target))) {
    return refused(
      `Your local branch ${branch} has commits the pull request's head does not have. Push them, or rename the branch, then try again.`,
    )
  }
  if ((await currentBranch(repositoryPath)) !== branch) {
    // Moving a branch another worktree has checked out would leave its files behind the head.
    const holder = await branchWorktreeHolder(repositoryPath, branch)
    if (holder !== null) {
      return refused(
        `${branch} is checked out in ${holder}. Switch that folder to another branch, or work on the request there, then try again.`,
      )
    }
    // `branch -f`, not `update-ref`: Git refuses a branch that a worktree in a stopped rebase or
    // bisect is on, which `worktree list` shows as detached. `--no-track` leaves its upstream as
    // the person set it: `target` is a remote-tracking ref, which Git would otherwise track.
    const updated = await runGit(repositoryPath, ['branch', '-f', '--no-track', branch, target])
    if (updated.code !== 0) {
      return refused(movingRefused(branch, updated.stderr))
    }
    const switched = await runGit(repositoryPath, ['switch', branch])
    return switched.code === 0
      ? null
      : refused(
          `Moved ${branch} to the pull request's head, but could not check it out, so the folder stays on the branch it was on: ${gitSaid(switched.stderr, 'Git refused it')}.`,
        )
  }
  const moved = await runGit(repositoryPath, ['merge', '--ff-only', target])
  return moved.code === 0
    ? null
    : refused(
        `Could not bring ${branch} up to the pull request's head: ${gitSaid(moved.stderr, 'Git refused it')}.`,
      )
}

/** Fetches the request's head and checks its branch out in `repositoryPath`. */
export async function checkoutChangeRequestWithGit(input: GitCheckoutInput) {
  const { repositoryPath, remoteName, request, signIn } = input
  const head = await fetchChangeRequestHead({
    projectPath: repositoryPath,
    remoteName,
    url: request.url,
    headRef: request.headRef,
    noun: 'pull request',
    crossRepository: null,
    headCommit: request.headCommit ?? null,
    gitCredential: signIn.credential,
    ...(signIn.advice === null ? {} : { signInAdvice: signIn.advice }),
  })
  if (!head.ok) return refused(head.message)
  const branch =
    head.trackingRef === null ? `pr-${String(request.number)}-${request.headRef}` : request.headRef
  const target = head.trackingRef ?? head.headRef
  const current = await commitOf(repositoryPath, `refs/heads/${branch}`)
  const failed =
    current === null
      ? await switchToNewBranch(
          repositoryPath,
          branch,
          target,
          head.trackingRef === null ? null : `${remoteName}/${request.headRef}`,
        )
      : await switchToExistingBranch(repositoryPath, branch, current, target)
  if (failed !== null) return failed
  const checkedOut: ChangeRequestCheckoutResult = { ok: true, reference: branch }
  return checkedOut
}
