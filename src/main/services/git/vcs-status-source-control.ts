import type { SourceControlProviderId } from '@shared/types/change-request'
import type { LocalVcsStatus } from '@shared/types/git'
import type { ChangeRequestCreation } from '@shared/types/vcs'
import { BROWSER_CREATE } from '@shared/utils/change-request-browser-url'
import { sourceControlRepositoryKey } from '@shared/types/source-control'
import { createLogger } from '../../logger'
import type { PrimaryRemote } from './primary-remote'
import {
  type ChangeRequestLookup,
  changeRequestLookupFor,
  findCurrentChangeRequest,
  NO_OPEN_CHANGE_REQUEST,
  type OpenChangeRequestState,
} from '../source-control/fork-change-requests'
import { changeRequestService } from '../source-control/change-request-service-runtime'
import { reportFoundChangeRequest } from '../source-control/found-change-request-listener'
import { sourceControlSettingsAccess } from '../source-control/source-control-runtime'
import {
  attentionForFailure,
  openWorkingTreeSourceControl,
  repositoryWebUrlFor,
} from '../source-control/working-tree-source-control'

const logger = createLogger('vcs-status-source-control')

/**
 * Whether a provider's host can create a request, and a draft one, as its driver says (ADR 0109),
 * for the Session Summary; null when OpenWaggle has no driver for it or its support did not load.
 * The remote VCS status asks while it looks the branch's request up through the same service.
 */
async function changeRequestCreationFor(provider: SourceControlProviderId) {
  const outcome = await changeRequestService().use(async (service) => ({
    ok: true as const,
    value: service.capabilities(provider),
  }))
  if (!outcome.ok || outcome.value === null) return null
  const creation: ChangeRequestCreation = {
    create: outcome.value.create,
    draftRequests: outcome.value.draftRequests,
    browserCreate: BROWSER_CREATE[provider],
  }
  return creation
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
  const scope = { workingPath: projectPath, refName, remote: primaryRemote }
  try {
    const { lookup, creation } = await resolveOpenChangeRequestState(projectPath, refName)
    const state: OpenChangeRequestState = settleChangeRequest(scope, lookup)
    return creation === undefined ? state : { ...state, changeRequestCreation: creation }
  } catch (error) {
    logger.warn('Could not look up the open change request for a working tree', {
      error: errorMessage(error),
    })
    return settleChangeRequest(scope, {
      kind: 'failed',
      state: NO_OPEN_CHANGE_REQUEST,
      probed: {},
      origin: null,
    })
  }
}

async function resolveOpenChangeRequestState(projectPath: string, refName: string) {
  const access = sourceControlSettingsAccess()
  const { resolution, sourceControl } = await openWorkingTreeSourceControl(projectPath, access, {
    probeRemote: true,
  })
  if (resolution.kind === 'undecided') {
    return {
      lookup: answered({ ...NO_OPEN_CHANGE_REQUEST, changeRequestAttention: resolution.attention }),
    }
  }
  if (!sourceControl) return { lookup: answered(NO_OPEN_CHANGE_REQUEST) }
  const probed =
    sourceControl.hostState.source === 'remote-refs'
      ? { sourceControlProvider: sourceControl.info, sourceControlHost: sourceControl.hostState }
      : {}
  const [current, creation] = await Promise.all([
    findCurrentChangeRequest(sourceControl, projectPath, refName, access),
    changeRequestCreationFor(sourceControl.info.id),
  ])
  const attention = current.result.ok
    ? null
    : attentionForFailure(current.result, sourceControl.info)
  return {
    lookup: changeRequestLookupFor(sourceControl.repository, current, attention, probed),
    creation,
  }
}

function answered(state: ChangeRequestLookup['state']) {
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
      const { changeRequest } = lookup.state
      if (changeRequest) {
        reportFoundChangeRequest({
          workingPath: scope.workingPath,
          refName: scope.refName,
          changeRequest,
        })
      }
    }
    return lookup.state
  }
  const remembered = lastKnownRequests.get(key)
  if (!remembered || !lends(remembered, scope, lookup)) return lookup.state
  return { ...remembered.state, ...lookup.probed }
}
