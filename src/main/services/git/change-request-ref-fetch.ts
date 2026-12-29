import type { ChangeRequestCheckoutResult } from '@shared/types/git'
import { networkGitOptions, runGit } from '../../adapters/git/run-git'
import { planChangeRequestFetch } from './change-request-refs'
import {
  commitOf,
  headBranchMoved,
  headSourceRef,
  listRemoteRefs,
  validBranchName,
} from './change-request-work-on-head'
import type { GitSignIn } from './git-host-credential'
import { type TokenFetchGit, tokenFetchGit } from './git-token-fetch'

/*
 * A Session's adoption of a change request's head (`checkoutChangeRequest` with `fetch`): in the
 * pull request tools' module, with Work on this's head fetch, so the fetch that presents a host
 * token runs locked down as `git-token-fetch.ts` says, and none of it loads at startup.
 */

/** Longer than a ref advertisement, because this transfers objects. */
const CHANGE_REQUEST_FETCH_TIMEOUT_MS = 30_000

/** The ref the head comes from; the numbered one unless the host's branch is the head. */
async function headRef(
  repositoryPath: string,
  remoteName: string,
  git: TokenFetchGit,
  numberedRef: string,
  head: { readonly branch: string; readonly commit: string } | null,
) {
  if (head === null || !(await validBranchName(repositoryPath, head.branch))) {
    return { ref: numberedRef, moved: false }
  }
  const branchRef = `refs/heads/${head.branch}`
  const listed = await listRemoteRefs(repositoryPath, remoteName, git, [numberedRef, branchRef])
  return headSourceRef(listed.commits, numberedRef, branchRef, {
    crossRepository: null,
    headCommit: head.commit,
  })
}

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
 *
 * `head` is the request's branch and commit as its host reports them, given only for a host whose
 * repositories of their own serve no numbered ref (TanStack Source): when the numbered ref is
 * missing, the head comes from that branch if it holds that commit.
 */
export async function fetchChangeRequestRef(
  repositoryPath: string,
  remoteName: string,
  changeRequestUrl: string,
  signIn: GitSignIn,
  head: { readonly branch: string; readonly commit: string } | null = null,
) {
  const plan = planChangeRequestFetch(changeRequestUrl)
  if (plan === null) {
    return {
      ok: false,
      code: 'unknown',
      message: `Could not tell which change request "${changeRequestUrl}" refers to.`,
    } satisfies ChangeRequestCheckoutResult
  }

  // A fetch reaches the network on an interactive path, so it is bounded and never prompts.
  const git = await tokenFetchGit(repositoryPath, remoteName, signIn.credential)
  if ('refusal' in git) {
    return {
      ok: false,
      code: 'unknown',
      message: git.refusal,
    } satisfies ChangeRequestCheckoutResult
  }
  const source = await headRef(repositoryPath, remoteName, git, plan.remoteRef, head)
  const moved = {
    ok: false,
    code: 'unknown',
    message: headBranchMoved(head?.branch ?? '', remoteName, 'pull request'),
  } satisfies ChangeRequestCheckoutResult
  if (source.moved) return moved
  const remoteRef = source.ref
  // From the head's branch, the fetch is checked against the host's head, and the ref it moved can
  // be put back.
  const branchHead = remoteRef === plan.remoteRef ? null : head
  const before = branchHead === null ? null : await commitOf(repositoryPath, plan.localRef)
  const refspec = `+${remoteRef}:${plan.localRef}`
  const result = await runGit(
    repositoryPath,
    [...git.args, 'fetch', '--', remoteName, refspec],
    networkGitOptions(CHANGE_REQUEST_FETCH_TIMEOUT_MS, git.env),
  )
  if (result.code !== 0) {
    const said = result.stderr.trim() || `Could not fetch ${remoteRef}.`
    return {
      ok: false,
      code: 'unknown',
      message: signIn.advice === null ? said : `${said} ${signIn.advice}`,
    } satisfies ChangeRequestCheckoutResult
  }
  // The branch can move between the `ls-remote` and the fetch: the base is the host's head or none,
  // and the ref goes back to where it was.
  if (branchHead !== null) {
    const fetched = await commitOf(repositoryPath, plan.localRef)
    if (fetched !== branchHead.commit) {
      const restore = before === null ? ['-d', plan.localRef] : [plan.localRef, before]
      await runGit(repositoryPath, ['update-ref', ...restore])
      return moved
    }
  }
  // The base ref the session should use: a local ref that exists regardless of forks.
  return { ok: true, reference: plan.localRef } satisfies ChangeRequestCheckoutResult
}
