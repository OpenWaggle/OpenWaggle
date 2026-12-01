import type {
  LocalVcsStatus,
  SourceControlAttention,
  SourceControlHostState,
  SourceControlProviderInfo,
  VcsChangeRequest,
} from '@shared/types/git'
import { createLogger } from '../../logger'
import type { PrimaryRemote } from '../../services/git/primary-remote'
import { findCurrentChangeRequest } from '../../services/source-control/fork-change-requests'
import { sourceControlSettingsAccess } from '../../services/source-control/source-control-runtime'
import {
  attentionForFailure,
  openWorkingTreeSourceControl,
  repositoryWebUrlFor,
} from '../../services/source-control/working-tree-source-control'

interface OpenChangeRequestState {
  readonly changeRequest: VcsChangeRequest | null
  readonly changeRequestAttention: SourceControlAttention | null
  readonly changeRequestAccount: string | null
  readonly sourceControlProvider?: SourceControlProviderInfo
  readonly sourceControlHost?: SourceControlHostState
}

const NO_OPEN_CHANGE_REQUEST: OpenChangeRequestState = {
  changeRequest: null,
  changeRequestAttention: null,
  changeRequestAccount: null,
}

const logger = createLogger('vcs-status-source-control')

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
}

/**
 * The last request each working tree's branch was answered with, so a lookup that fails for a
 * passing reason keeps it. The remote status is re-read every turn; answering "no request" on a
 * timeout or a rate limit swapped the Session Summary's "View PR" link for "Create PR" until the
 * next read, which read as the link flashing on most turns.
 */
const lastKnownRequests = new Map<string, LastKnownRequest>()

function lastKnownRequestKey(projectPath: string, refName: string) {
  return `${projectPath}\u0000${refName}`
}

function rememberRequest(key: string, state: OpenChangeRequestState) {
  lastKnownRequests.delete(key)
  if (state.changeRequest === null) return
  lastKnownRequests.set(key, { state, confirmedAt: Date.now() })
  if (lastKnownRequests.size <= LAST_KNOWN_REQUEST_LIMIT) return
  const oldest = lastKnownRequests.keys().next()
  if (!oldest.done) lastKnownRequests.delete(oldest.value)
}

/** The answer to show: a known one is remembered, an unknown one falls back to the last known. */
function settleRequest(key: string, lookup: ChangeRequestLookup) {
  if (lookup.known) {
    rememberRequest(key, lookup.state)
    return lookup.state
  }
  const lastKnown = lastKnownRequests.get(key)
  if (!lastKnown || Date.now() - lastKnown.confirmedAt > LAST_KNOWN_REQUEST_MAX_AGE_MS) {
    return lookup.state
  }
  return { ...lastKnown.state, ...lookup.probed }
}

/** What a lookup said, and whether it said it for sure or failed for a passing reason. */
type ChangeRequestLookup =
  | { readonly known: true; readonly state: OpenChangeRequestState }
  | {
      readonly known: false
      readonly state: OpenChangeRequestState
      readonly probed: Pick<OpenChangeRequestState, 'sourceControlProvider' | 'sourceControlHost'>
    }

type LocalSourceControlState = Pick<
  LocalVcsStatus,
  | 'sourceControlProvider'
  | 'sourceControlHost'
  | 'sourceControlAttention'
  | 'sourceControlRepositoryUrl'
>

const NO_LOCAL_SOURCE_CONTROL: LocalSourceControlState = {
  sourceControlProvider: null,
  sourceControlHost: null,
  sourceControlAttention: null,
  sourceControlRepositoryUrl: null,
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Offline source-control state for the Local VCS status: never probes the remote, and never
 * fails the status, since branch and working-tree state do not depend on it.
 */
export async function localSourceControlState(
  projectPath: string,
  primaryRemote: PrimaryRemote | null,
) {
  if (!primaryRemote) return NO_LOCAL_SOURCE_CONTROL
  try {
    return await resolveLocalSourceControlState(projectPath)
  } catch (error) {
    logger.warn('Could not resolve the source-control host for a working tree', {
      error: errorMessage(error),
    })
    return NO_LOCAL_SOURCE_CONTROL
  }
}

async function resolveLocalSourceControlState(projectPath: string) {
  const none = NO_LOCAL_SOURCE_CONTROL
  const { resolution } = await openWorkingTreeSourceControl(
    projectPath,
    sourceControlSettingsAccess(),
    { probeRemote: false },
  )
  if (resolution.kind === 'resolved') {
    return {
      sourceControlProvider: {
        id: resolution.repository.provider,
        host: resolution.repository.host,
      },
      sourceControlHost: resolution.hostState,
      sourceControlAttention: resolution.attention,
      sourceControlRepositoryUrl: repositoryWebUrlFor(resolution.repository),
    } satisfies LocalSourceControlState
  }
  if (resolution.kind === 'undecided') {
    return {
      ...none,
      sourceControlHost: resolution.hostState,
      sourceControlAttention: resolution.attention,
    } satisfies LocalSourceControlState
  }
  return none
}

/**
 * Open change request for the current ref via the source-control provider (WS3, ADR 0048).
 * Never fails the whole remote status: provider, CLI, and auth failures become attention, and
 * anything unexpected is logged and leaves the request unknown.
 */
export async function resolveOpenChangeRequest(
  projectPath: string,
  refName: string | null,
  primaryRemote: PrimaryRemote | null,
) {
  if (!refName || !primaryRemote) return NO_OPEN_CHANGE_REQUEST
  const key = lastKnownRequestKey(projectPath, refName)
  try {
    return settleRequest(key, await resolveOpenChangeRequestState(projectPath, refName))
  } catch (error) {
    logger.warn('Could not look up the open change request for a working tree', {
      error: errorMessage(error),
    })
    return settleRequest(key, { known: false, state: NO_OPEN_CHANGE_REQUEST, probed: {} })
  }
}

async function resolveOpenChangeRequestState(projectPath: string, refName: string) {
  const access = sourceControlSettingsAccess()
  const { resolution, sourceControl } = await openWorkingTreeSourceControl(projectPath, access, {
    probeRemote: true,
  })
  if (resolution.kind === 'undecided') {
    return known({ ...NO_OPEN_CHANGE_REQUEST, changeRequestAttention: resolution.attention })
  }
  if (!sourceControl) return known(NO_OPEN_CHANGE_REQUEST)
  const probed =
    sourceControl.hostState.source === 'remote-refs'
      ? { sourceControlProvider: sourceControl.info, sourceControlHost: sourceControl.hostState }
      : {}
  const current = await findCurrentChangeRequest(sourceControl, projectPath, refName, access)
  if (current.result.ok) {
    return known({
      changeRequest: current.result.changeRequest,
      changeRequestAttention: null,
      changeRequestAccount: current.provider.account(),
      ...probed,
    })
  }
  const attention = attentionForFailure(current.result, sourceControl.info)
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
  const passing =
    attention === null &&
    (code === 'unknown' || (code === 'no-change-request' && current.forkLookupFailed))
  const lookup: ChangeRequestLookup = passing
    ? { known: false, state, probed }
    : { known: true, state }
  return lookup
}

function known(state: OpenChangeRequestState) {
  const lookup: ChangeRequestLookup = { known: true, state }
  return lookup
}
