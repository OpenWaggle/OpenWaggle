import type { WorkOnChangeRequestRefusal } from '@shared/types/change-request-work-on'
import { networkGitOptions } from '../../adapters/git/run-git'
import { planChangeRequestFetch } from './change-request-refs'
import { runWithGitNetworkLock } from './mutation-lock'
import { runGit } from './shared'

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
    `Could not fetch the ${input.noun}'s head from ${input.remoteName}${why ? `: ${why}` : ''}. Check your connection and your sign-in for that remote, then try again.`,
  )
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

async function fetchUnderNetworkLock(
  input: ChangeRequestHeadInput,
  plan: { readonly remoteRef: string; readonly localRef: string },
) {
  const network = networkGitOptions(HEAD_FETCH_TIMEOUT_MS)
  const listed = await runGit(
    input.projectPath,
    ['ls-remote', input.remoteName, `refs/heads/${input.headRef}`],
    network,
  )
  if (listed.code !== 0) return fetchFailed(input, listed.stderr)
  const branchListed = listed.stdout.trim() !== ''
  const trackingRef = `refs/remotes/${input.remoteName}/${input.headRef}`
  const refspecs = [
    `+${plan.remoteRef}:${plan.localRef}`,
    ...(branchListed ? [`+refs/heads/${input.headRef}:${trackingRef}`] : []),
  ]
  const fetched = await runGit(input.projectPath, ['fetch', input.remoteName, ...refspecs], network)
  if (fetched.code !== 0) return fetchFailed(input, fetched.stderr)
  return { branchListed, trackingRef }
}

/**
 * Fetches the request's head into `refs/openwaggle/change-requests/<number>`, and the remote's
 * branch of the head's name when it has one. The request is the remote's own (not a fork's) when
 * that branch holds the head: the numbered ref can lag a push by a moment, so holding, not
 * equality, is what counts.
 */
export async function fetchChangeRequestHead(input: ChangeRequestHeadInput) {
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
  const holdsHead =
    fetched.branchListed && (await isAncestor(input.projectPath, headCommit, fetched.trackingRef))
  const head: FetchedChangeRequestHead = {
    ok: true,
    headRef: plan.localRef,
    headCommit,
    trackingRef: holdsHead ? fetched.trackingRef : null,
  }
  return head
}
