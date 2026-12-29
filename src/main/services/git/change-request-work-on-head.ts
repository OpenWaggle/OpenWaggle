import type { WorkOnChangeRequestRefusal } from '@shared/types/change-request-work-on'
import { networkGitOptions, runGit } from '../../adapters/git/run-git'
import { planChangeRequestFetch } from './change-request-refs'
import type { GitHostCredential } from './git-host-credential'
import { type TokenFetchGit, tokenFetchGit } from './git-token-fetch'
import { runWithGitNetworkLock } from './mutation-lock'

/*
 * "Work on this" (issue #702 story 44), its network half: the request's head comes down by the
 * request's address, as `fetchChangeRequestRef` fetches it, so a fork's head works, and no working
 * tree is touched. The remote's branch of the head's name comes down too when there is one, so the
 * caller can tell a same-repository request (that branch holds the head) from a fork's.
 */

/** Longer than a ref advertisement, because this transfers objects. */
const HEAD_FETCH_TIMEOUT_MS = 30_000

export interface ChangeRequestHeadInput {
  readonly projectPath: string
  readonly remoteName: string
  readonly url: string
  readonly headRef: string
  /** "pull request" or "merge request", for the sentences a person reads. */
  readonly noun: string
  /** The head is in another repository, as the host reports it; null when the host does not say. */
  readonly crossRepository: boolean | null
  /** The head's commit as the host reports it, when it does. */
  readonly headCommit?: string | null
  /** The token Git signs in to the remote's host with; null leaves Git's own sign-in. */
  readonly gitCredential?: GitHostCredential | null
  /** What a failed fetch tells the person to do, in place of checking their sign-in. */
  readonly signInAdvice?: string
}

export interface WorkOnRefused {
  readonly ok: false
  readonly reason: WorkOnChangeRequestRefusal
  readonly message: string
}

export interface FetchedChangeRequestHead {
  readonly ok: true
  /** The local ref holding the request's head commit, under `refs/openwaggle/`. */
  readonly headRef: string
  readonly headCommit: string
  /** The remote-tracking ref of the head's branch when the remote has one that holds the head. */
  readonly trackingRef: string | null
}

export function refusedWorkOn(reason: WorkOnChangeRequestRefusal, message: string) {
  const refused: WorkOnRefused = { ok: false, reason, message }
  return refused
}

function fetchFailed(input: ChangeRequestHeadInput, stderr: string) {
  const why = stderr.trim().split('\n').at(-1)?.trim()
  return refusedWorkOn(
    'fetch-failed',
    `Could not fetch the ${input.noun}'s head from ${input.remoteName}${why ? `: ${why}` : ''}. ${input.signInAdvice ?? 'Check your connection and your sign-in for that remote, then try again.'}`,
  )
}

export async function validBranchName(projectPath: string, branch: string) {
  const result = await runGit(projectPath, ['check-ref-format', '--branch', branch])
  return result.code === 0
}

export async function commitOf(projectPath: string, ref: string) {
  const result = await runGit(projectPath, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
  return result.code === 0 ? result.stdout.trim() : null
}

/** Whether `ancestor` is `descendant` or one of its ancestors. */
export async function isAncestor(projectPath: string, ancestor: string, descendant: string) {
  const result = await runGit(projectPath, ['merge-base', '--is-ancestor', ancestor, descendant])
  return result.code === 0
}

/** The commit each of `refs` names on the remote, in one `ls-remote`; a missing ref is absent. */
export async function listRemoteRefs(
  projectPath: string,
  remoteName: string,
  git: TokenFetchGit,
  refs: readonly string[],
) {
  const listed = await runGit(
    projectPath,
    [...git.args, 'ls-remote', '--', remoteName, ...refs],
    networkGitOptions(HEAD_FETCH_TIMEOUT_MS, git.env),
  )
  const commits = new Map<string, string>()
  for (const line of listed.stdout.split('\n')) {
    const [commit, ref] = line.split('\t')
    if (commit !== undefined && ref !== undefined) {
      commits.set(ref.trim(), commit.trim())
    }
  }
  return { code: listed.code, commits, stderr: listed.stderr }
}

/**
 * Where the head comes from. A host with no numbered ref (a TanStack Source repository of its own,
 * unlike one it syncs from GitHub) has the head as the branch itself. When the host names the head
 * commit, the branch is taken only at that commit, and `moved` says it is somewhere else; when the
 * host names none, only for a request the host says is not a fork's.
 */
export function headSourceRef(
  commits: ReadonlyMap<string, string>,
  numberedRef: string,
  branchRef: string,
  own: { readonly crossRepository: boolean | null; readonly headCommit: string | null },
) {
  const branchCommit = commits.get(branchRef)
  const fromBranch = !commits.has(numberedRef) && branchCommit !== undefined
  const matches =
    own.headCommit === null ? own.crossRepository === false : branchCommit === own.headCommit
  const moved = fromBranch && own.headCommit !== null && !matches && own.crossRepository !== true
  return { ref: fromBranch && matches ? branchRef : numberedRef, moved }
}

/** What the person reads when the head's branch is not at the commit the host names. */
export function headBranchMoved(branch: string, remoteName: string, noun: string) {
  return `${branch} on ${remoteName} is not at the ${noun}'s head, so OpenWaggle did not take it: the branch moved on after the host was read, or it is another branch of that name. Refresh the ${noun}, then try again.`
}

/**
 * Whether the remote has a branch of the head's name, and whether it has the request's numbered
 * ref. A fork's head's branch is never asked for, and its numbered ref is fetched without asking.
 */
async function listsHeadRefs(input: ChangeRequestHeadInput, git: TokenFetchGit, remoteRef: string) {
  if (input.crossRepository === true) {
    return { code: 0, commits: new Map([[remoteRef, '']]), stderr: '' }
  }
  const branchRef = `refs/heads/${input.headRef}`
  return listRemoteRefs(input.projectPath, input.remoteName, git, [branchRef, remoteRef])
}

async function fetchUnderNetworkLock(
  input: ChangeRequestHeadInput,
  plan: { readonly remoteRef: string; readonly localRef: string },
) {
  // The head's fetch and `ls-remote` are signed in with the request's credential, if any, and
  // neither runs where the repository's own config could route the token elsewhere.
  const git = await tokenFetchGit(input.projectPath, input.remoteName, input.gitCredential ?? null)
  if ('refusal' in git) return refusedWorkOn('fetch-failed', git.refusal)
  const listed = await listsHeadRefs(input, git, plan.remoteRef)
  if (listed.code !== 0) return fetchFailed(input, listed.stderr)
  const branchRef = `refs/heads/${input.headRef}`
  const branchListed = listed.commits.has(branchRef)
  const trackingRef = `refs/remotes/${input.remoteName}/${input.headRef}`
  const headSource = headSourceRef(listed.commits, plan.remoteRef, branchRef, {
    crossRepository: input.crossRepository,
    headCommit: input.headCommit ?? null,
  })
  if (headSource.moved) {
    return refusedWorkOn(
      'fetch-failed',
      headBranchMoved(input.headRef, input.remoteName, input.noun),
    )
  }
  const refspecs = [
    `+${headSource.ref}:${plan.localRef}`,
    ...(branchListed ? [`+${branchRef}:${trackingRef}`] : []),
  ]
  const fetched = await runGit(
    input.projectPath,
    [...git.args, 'fetch', '--', input.remoteName, ...refspecs],
    networkGitOptions(HEAD_FETCH_TIMEOUT_MS, git.env),
  )
  if (fetched.code !== 0) return fetchFailed(input, fetched.stderr)
  return { branchListed, trackingRef }
}

/** Whether the remote's branch of the head's name is the request's own branch. */
async function isRequestBranch(
  input: ChangeRequestHeadInput,
  headCommit: string,
  fetched: { readonly branchListed: boolean; readonly trackingRef: string },
) {
  if (!fetched.branchListed) return false
  if (input.crossRepository !== null) return !input.crossRepository
  // The host does not say: the branch is the request's when it holds the head. The numbered ref
  // can lag a push by a moment, so holding, not equality, is what counts.
  return isAncestor(input.projectPath, headCommit, fetched.trackingRef)
}

/**
 * Fetches the request's head into `refs/openwaggle/change-requests/<number>`, and the remote's
 * branch of the head's name when it is the request's own: the host says whether the head is a
 * fork's, and Git decides only when it does not. A head name Git refuses is refused before any
 * network call.
 */
export async function fetchChangeRequestHead(input: ChangeRequestHeadInput) {
  if (!(await validBranchName(input.projectPath, input.headRef))) {
    return refusedWorkOn(
      'unsupported',
      `The ${input.noun}'s branch ${input.headRef} is not a name Git accepts here.`,
    )
  }
  const plan = planChangeRequestFetch(input.url)
  if (plan === null) {
    return refusedWorkOn(
      'unsupported',
      `OpenWaggle cannot tell which ${input.noun} ${input.url} is, so it cannot check it out.`,
    )
  }
  const fetched = await runWithGitNetworkLock(input.projectPath, () =>
    fetchUnderNetworkLock(input, plan),
  )
  if ('ok' in fetched) return fetched
  const headCommit = await commitOf(input.projectPath, plan.localRef)
  if (headCommit === null) return fetchFailed(input, '')
  const holdsHead = await isRequestBranch(input, headCommit, fetched)
  const head: FetchedChangeRequestHead = {
    ok: true,
    headRef: plan.localRef,
    headCommit,
    trackingRef: holdsHead ? fetched.trackingRef : null,
  }
  return head
}
