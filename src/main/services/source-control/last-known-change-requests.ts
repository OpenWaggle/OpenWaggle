import type {
  SourceControlAttention,
  SourceControlHostState,
  SourceControlProviderInfo,
  VcsChangeRequest,
} from '@shared/types/git'
import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import { sourceControlRepositoryKey } from '@shared/types/source-control'
import type { PrimaryRemote } from '../git/primary-remote'
import type { CurrentChangeRequest } from './fork-change-requests'

/** The open change request part of the VCS remote status. */
export interface OpenChangeRequestState {
  readonly changeRequest: VcsChangeRequest | null
  readonly changeRequestAttention: SourceControlAttention | null
  readonly changeRequestAccount: string | null
  readonly sourceControlProvider?: SourceControlProviderInfo
  readonly sourceControlHost?: SourceControlHostState
}

export const NO_OPEN_CHANGE_REQUEST: OpenChangeRequestState = {
  changeRequest: null,
  changeRequestAttention: null,
  changeRequestAccount: null,
}

type ProbedHost = Pick<OpenChangeRequestState, 'sourceControlProvider' | 'sourceControlHost'>

/**
 * What a lookup said. `answered` and `found` are sure; the other two failed for a passing reason:
 * `failed` asked nothing for sure (a timeout, a rate limit, a dropped connection), and
 * `fork-failed` heard "no request" from the remote's own repository but could not ask the
 * repository it was forked from or its `upstream` remote.
 */
export type ChangeRequestLookup =
  | { readonly kind: 'answered'; readonly state: OpenChangeRequestState }
  | {
      readonly kind: 'found'
      readonly state: OpenChangeRequestState
      /** The primary remote's repository. */
      readonly origin: SourceControlRepositoryIdentity
      /** The repository the request lives in: the origin, its fork parent or `upstream`. */
      readonly holder: SourceControlRepositoryIdentity
    }
  | {
      readonly kind: 'failed'
      readonly state: OpenChangeRequestState
      readonly probed: ProbedHost
      /** The primary remote's repository, when it was resolved before the lookup failed. */
      readonly origin: SourceControlRepositoryIdentity | null
    }
  | {
      readonly kind: 'fork-failed'
      readonly state: OpenChangeRequestState
      readonly probed: ProbedHost
      readonly origin: SourceControlRepositoryIdentity
    }

/** Classifies a finished lookup of the current branch's change request. */
export function changeRequestLookupFor(
  origin: SourceControlRepositoryIdentity,
  current: CurrentChangeRequest,
  attention: SourceControlAttention | null,
  probed: ProbedHost,
) {
  if (current.result.ok) {
    const lookup: ChangeRequestLookup = {
      kind: 'found',
      state: {
        changeRequest: current.result.changeRequest,
        changeRequestAttention: null,
        changeRequestAccount: current.provider.account(),
        ...probed,
      },
      origin,
      holder: current.repository,
    }
    return lookup
  }
  const state: OpenChangeRequestState = {
    ...NO_OPEN_CHANGE_REQUEST,
    changeRequestAttention: attention,
    ...probed,
  }
  /*
   * A fix the user must make, "no request", and a request outside the approved repository are
   * answers. An unexplained failure, or "no request" from a remote whose fork parent could not be
   * asked, failed in passing.
   */
  const code = current.result.code
  if (attention === null && code === 'unknown') {
    const lookup: ChangeRequestLookup = { kind: 'failed', state, probed, origin }
    return lookup
  }
  if (attention === null && code === 'no-change-request' && current.forkLookupFailed) {
    const lookup: ChangeRequestLookup = { kind: 'fork-failed', state, probed, origin }
    return lookup
  }
  const lookup: ChangeRequestLookup = { kind: 'answered', state }
  return lookup
}

/** Where a lookup asked: a working tree's branch, through its primary remote. */
export interface ChangeRequestLookupScope {
  readonly workingPath: string
  readonly refName: string
  readonly remote: PrimaryRemote
}

/** Working trees and branches whose last answered request is remembered (oldest dropped first). */
const LAST_KNOWN_REQUEST_LIMIT = 256

/**
 * How long a remembered request outlives its last confirmation: several remote reads. A lookup
 * that keeps failing must not show a request that was merged or closed meanwhile as open.
 */
const LAST_KNOWN_REQUEST_MAX_AGE_MS = 120_000

interface LastKnownRequest {
  readonly state: OpenChangeRequestState
  readonly confirmedAt: number
  /** The primary remote the request was found through. */
  readonly remote: PrimaryRemote
  /** Repository keys of the remote's repository and of the one holding the request. */
  readonly origin: string
  readonly holder: string
}

/**
 * The last request each working tree's branch was answered with, so a lookup that fails for a
 * passing reason keeps it. The remote status is re-read every turn; answering "no request" on a
 * timeout or a rate limit swapped the Session Summary's "View PR" link for "Create PR" until the
 * next read, which read as the link flashing on most turns.
 */
const lastKnownRequests = new Map<string, LastKnownRequest>()

function lastKnownRequestKey(scope: ChangeRequestLookupScope) {
  return `${scope.workingPath}\u0000${scope.refName}`
}

function remember(key: string, remembered: LastKnownRequest) {
  lastKnownRequests.set(key, remembered)
  if (lastKnownRequests.size <= LAST_KNOWN_REQUEST_LIMIT) return
  const oldest = lastKnownRequests.keys().next()
  if (!oldest.done) lastKnownRequests.delete(oldest.value)
}

function sameRemote(left: PrimaryRemote, right: PrimaryRemote) {
  return left.name === right.name && left.url === right.url
}

/**
 * Whether a remembered request still stands for a lookup that failed in passing. It must have been
 * found through the same remote and repository; when the remote's own repository said "no
 * request", it must live in a fork parent or `upstream`, since the origin's answer is sure.
 */
function lends(
  remembered: LastKnownRequest,
  scope: ChangeRequestLookupScope,
  lookup: Extract<ChangeRequestLookup, { kind: 'failed' | 'fork-failed' }>,
) {
  if (Date.now() - remembered.confirmedAt > LAST_KNOWN_REQUEST_MAX_AGE_MS) return false
  if (!sameRemote(remembered.remote, scope.remote)) return false
  if (lookup.origin && sourceControlRepositoryKey(lookup.origin) !== remembered.origin) return false
  return lookup.kind === 'failed' || remembered.holder !== remembered.origin
}

/** The answer to show: a sure one is remembered, one that failed in passing falls back to it. */
export function settleChangeRequest(scope: ChangeRequestLookupScope, lookup: ChangeRequestLookup) {
  const key = lastKnownRequestKey(scope)
  if (lookup.kind === 'answered' || lookup.kind === 'found') {
    lastKnownRequests.delete(key)
    if (lookup.kind === 'found') {
      remember(key, {
        state: lookup.state,
        confirmedAt: Date.now(),
        remote: scope.remote,
        origin: sourceControlRepositoryKey(lookup.origin),
        holder: sourceControlRepositoryKey(lookup.holder),
      })
    }
    return lookup.state
  }
  const remembered = lastKnownRequests.get(key)
  if (!remembered || !lends(remembered, scope, lookup)) return lookup.state
  return { ...remembered.state, ...lookup.probed }
}
