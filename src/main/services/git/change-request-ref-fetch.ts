import type { ChangeRequestCheckoutResult } from '@shared/types/git'
import { networkGitOptions, runGit } from '../../adapters/git/run-git'
import { planChangeRequestFetch } from './change-request-refs'
import type { GitSignIn } from './git-host-credential'
import { tokenFetchGit } from './git-token-fetch'

/*
 * A Session's adoption of a change request's head (`checkoutChangeRequest` with `fetch`): in the
 * pull request tools' module, with Work on this's head fetch, so the fetch that presents a host
 * token runs locked down as `git-token-fetch.ts` says, and none of it loads at startup.
 */

/** Longer than a ref advertisement, because this transfers objects. */
const CHANGE_REQUEST_FETCH_TIMEOUT_MS = 30_000

/**
 * Make a change request's head commit available locally without touching any working tree.
 *
 * A worktree-mode session only needs the commit as a base for its own tree. Running the provider's
 * checkout instead switched the user's opened checkout to the change-request branch as a side
 * effect - a real branch switch of a tree the session does not even use, which would also fail or
 * leave partial state on a dirty checkout.
 *
 * The reference here is the change request's URL, not its head branch name: the branch only exists
 * on `origin` for a same-repository change request, so a fork-based one either failed to fetch or
 * silently resolved to an unrelated `origin` branch of the same name. Returns the local ref the
 * caller should record as its base.
 */
export async function fetchChangeRequestRef(
  repositoryPath: string,
  remoteName: string,
  changeRequestUrl: string,
  signIn: GitSignIn,
) {
  const plan = planChangeRequestFetch(changeRequestUrl)
  if (plan === null) {
    return {
      ok: false,
      code: 'unknown',
      message: `Could not tell which change request "${changeRequestUrl}" refers to.`,
    } satisfies ChangeRequestCheckoutResult
  }

  const refspec = `+${plan.remoteRef}:${plan.localRef}`
  // A fetch reaches the network on an interactive path, so it is bounded and never prompts.
  const git = await tokenFetchGit(repositoryPath, remoteName, signIn.credential)
  const result = await runGit(
    repositoryPath,
    [...git.args, 'fetch', remoteName, refspec],
    networkGitOptions(CHANGE_REQUEST_FETCH_TIMEOUT_MS, git.env),
  )
  if (result.code !== 0) {
    const said = result.stderr.trim() || `Could not fetch ${plan.remoteRef}.`
    const advice = git.advice ?? signIn.advice
    return {
      ok: false,
      code: 'unknown',
      message: advice === null ? said : `${said} ${advice}`,
    } satisfies ChangeRequestCheckoutResult
  }
  // The base ref the session should use: a local ref that exists regardless of forks.
  return { ok: true, reference: plan.localRef } satisfies ChangeRequestCheckoutResult
}
