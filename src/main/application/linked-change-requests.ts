import { LINKED_CHANGE_REQUEST_SUMMARY_MAX_SESSIONS } from '@shared/schemas/linked-change-request'
import type { SessionId } from '@shared/types/brand'
import type { VcsChangeRequest } from '@shared/types/change-request'
import {
  type LinkChangeRequestResult,
  type LinkedChangeRequest,
  type LinkedChangeRequestGlyph,
  type LinkedChangeRequestIdentity,
  type LinkedChangeRequestSnapshot,
  type LinkedChangeRequestSource,
  type LinkedChangeRequestSummaries,
  type LinkedChangeRequestTarget,
  MAX_SESSION_CHANGE_REQUEST_LINKS,
  type SessionLinkedChangeRequestSummary,
  type UnlinkChangeRequestResult,
} from '@shared/types/linked-change-request'
import {
  answeredByGitHub,
  linkedChangeRequestIdentityFromUrl,
  linkedChangeRequestIdentityOf,
  linkedChangeRequestKey,
} from '@shared/utils/change-request-url'
import * as Effect from 'effect/Effect'
import {
  isWorkingWhileChecksRun,
  mainLinkedChangeRequest,
} from '../domain/source-control/linked-change-request-summary'
import { changeRequestsCreatedByCommand } from '../domain/source-control/shell-created-change-requests'
import { createLogger } from '../logger'
import {
  LinkedChangeRequestRepository,
  type LinkedChangeRequestSnapshotPatch,
} from '../ports/linked-change-request-repository'
import { sourceControlSettingsAccess } from '../services/source-control/source-control-runtime'
import { settingsGitHubHostTest } from '../services/source-control/source-control-settings-access'
import { publishSessionHostEvent } from '../session-host/session-host-events'

const logger = createLogger('linked-change-requests')

/** Tells windows that a Session's links, or the snapshot of one of them, changed. */
function publishLinksChanged(sessionId: SessionId) {
  publishSessionHostEvent({ kind: 'session-change-requests-changed', sessionId })
}

type LinkedListener = (identity: LinkedChangeRequestIdentity) => void
const linkedListeners = new Set<LinkedListener>()

/** Hears of each link a Session gains or gets back; the snapshot follower fills it in. */
export function onChangeRequestLinked(listener: LinkedListener) {
  linkedListeners.add(listener)
  return () => {
    linkedListeners.delete(listener)
  }
}

function refused(reason: Extract<LinkChangeRequestResult, { status: 'refused' }>['reason']) {
  const messages = {
    'invalid-url': 'Paste the web address of a pull request or merge request.',
    'session-not-found': 'This session no longer exists.',
    'limit-reached': `This session already has ${MAX_SESSION_CHANGE_REQUEST_LINKS} linked change requests. Unlink one to link another.`,
  } as const
  const result: LinkChangeRequestResult = { status: 'refused', reason, message: messages[reason] }
  return result
}

function linkIdentity(
  sessionId: SessionId,
  identity: LinkedChangeRequestIdentity,
  source: LinkedChangeRequestSource,
  snapshot?: LinkedChangeRequestSnapshotPatch,
) {
  return Effect.gen(function* () {
    const repository = yield* LinkedChangeRequestRepository
    const outcome = yield* repository.upsert({
      sessionId,
      identity,
      source,
      now: Date.now(),
      ...(snapshot === undefined ? {} : { snapshot }),
    })
    if (outcome.status === 'linked') {
      if (outcome.changed) {
        publishLinksChanged(sessionId)
        for (const listener of linkedListeners) listener(identity)
      }
      const result: LinkChangeRequestResult = {
        status: outcome.changed ? 'linked' : 'unchanged',
        link: outcome.link,
      }
      return result
    }
    if (outcome.status === 'dismissed') {
      const result: LinkChangeRequestResult = { status: 'dismissed' }
      return result
    }
    return refused(outcome.status)
  })
}

/** The hosts Settings make GitHub (`settingsGitHubHostTest`). */
function settingsGitHubHosts() {
  return Effect.promise(() => sourceControlSettingsAccess().read()).pipe(
    Effect.map(settingsGitHubHostTest),
  )
}

/**
 * Links a change request to a Session. The identity is always read from the target's URL (a
 * request on a host OpenWaggle does not know becomes a plain link). A `composer` link names a
 * request OpenWaggle's own driver created, so its host is GitHub's when its shape is; a link the
 * person or the agent names is GitHub's only on a host their Settings map to GitHub. The agent's
 * tools call it with `agent-tool`, the person's Host UI channel with `person`.
 */
export function linkChangeRequest(
  sessionId: SessionId,
  target: LinkedChangeRequestTarget,
  source: LinkedChangeRequestSource,
  snapshot?: LinkedChangeRequestSnapshotPatch,
) {
  return Effect.gen(function* () {
    const isGitHubHost = source === 'composer' ? answeredByGitHub : yield* settingsGitHubHosts()
    const identity = linkedChangeRequestIdentityOf(target, isGitHubHost)
    if (!identity) return refused('invalid-url')
    return yield* linkIdentity(sessionId, identity, source, snapshot)
  })
}

/**
 * Removes a link the person no longer wants. It stays recorded as dismissed, so the next lookup
 * of the Session's branch does not link it again; linking it by hand brings it back.
 */
export function unlinkChangeRequest(sessionId: SessionId, target: LinkedChangeRequestTarget) {
  return Effect.gen(function* () {
    const identity = linkedChangeRequestIdentityOf(target)
    if (!identity) return { status: 'not-linked' } satisfies UnlinkChangeRequestResult
    const repository = yield* LinkedChangeRequestRepository
    const dismissed = yield* repository.dismiss({
      sessionId,
      key: linkedChangeRequestKey(identity),
      now: Date.now(),
    })
    if (!dismissed) return { status: 'not-linked' } satisfies UnlinkChangeRequestResult
    publishLinksChanged(sessionId)
    return { status: 'unlinked' } satisfies UnlinkChangeRequestResult
  })
}

/** Every link of one Session, oldest first. */
export function listSessionLinkedChangeRequests(sessionId: SessionId) {
  return LinkedChangeRequestRepository.pipe(
    Effect.flatMap((repository) => repository.listForSession(sessionId)),
  )
}

function glyphOf(link: LinkedChangeRequest) {
  const glyph: LinkedChangeRequestGlyph = {
    key: link.key,
    url: link.identity.url,
    provider: link.identity.provider,
    number: link.identity.number,
    title: link.snapshot?.title ?? null,
    state: link.snapshot?.state ?? null,
    failedChecks: link.snapshot?.checks?.failed ?? null,
    reviewDecision: link.snapshot?.reviewDecision ?? null,
    watch: link.watch,
  }
  return glyph
}

/**
 * The links of many Sessions at once, compact, for the sidebar: one query whatever the number of
 * Sessions. No ids reads the most recently updated Sessions, at most
 * `LINKED_CHANGE_REQUEST_SUMMARY_MAX_SESSIONS`, and says when others were left out. A Session with
 * no links is left out. `afterRead` hears the links read, for the window's background refresh.
 */
export function listLinkedChangeRequestSummaries(
  sessionIds: readonly SessionId[] | null,
  afterRead?: (links: readonly LinkedChangeRequest[]) => void,
) {
  return Effect.gen(function* () {
    if (sessionIds?.length === 0) return summariesOf([], false)
    const repository = yield* LinkedChangeRequestRepository
    const links = yield* repository.listForSessions(sessionIds)
    afterRead?.(links)
    const bySession = new Map<SessionId, LinkedChangeRequest[]>()
    for (const link of links) {
      const sessionLinks = bySession.get(link.sessionId) ?? []
      sessionLinks.push(link)
      bySession.set(link.sessionId, sessionLinks)
    }
    // The repository reads one Session past the bound, most recent first, to tell it was reached.
    const truncated =
      sessionIds === null && bySession.size > LINKED_CHANGE_REQUEST_SUMMARY_MAX_SESSIONS
    const summaries = [...bySession]
      .slice(0, LINKED_CHANGE_REQUEST_SUMMARY_MAX_SESSIONS)
      .flatMap(([sessionId, sessionLinks]) => {
        const main = mainLinkedChangeRequest(sessionLinks)
        if (main === null) return []
        const summary: SessionLinkedChangeRequestSummary = {
          sessionId,
          requests: sessionLinks.map(glyphOf),
          mainKey: main.key,
          workingWhileChecksRun: isWorkingWhileChecksRun(sessionLinks),
        }
        return [summary]
      })
    return summariesOf(summaries, truncated)
  })
}

function summariesOf(summaries: readonly SessionLinkedChangeRequestSummary[], truncated: boolean) {
  const result: LinkedChangeRequestSummaries = { summaries, truncated }
  return result
}

/**
 * Writes what the Host last read of a request to every link of it, and tells the windows of each
 * Session whose link changed. The Host's follower of linked requests calls it.
 */
export function updateLinkedChangeRequestSnapshot(
  identity: LinkedChangeRequestIdentity,
  snapshot: LinkedChangeRequestSnapshot,
) {
  return Effect.gen(function* () {
    const repository = yield* LinkedChangeRequestRepository
    const changed = yield* repository.updateSnapshot({
      key: linkedChangeRequestKey(identity),
      snapshot,
    })
    for (const sessionId of changed) publishLinksChanged(sessionId)
    return changed
  })
}

/** A request found for a working tree's branch (the VCS remote status), with its repository. */
export interface FoundBranchChangeRequest {
  readonly workingPath: string
  readonly changeRequest: VcsChangeRequest
}

/**
 * Links the request a branch lookup found to the Sessions that work in that managed worktree. A
 * link the person dismissed stays dismissed. A lookup that finds no request removes nothing: the
 * request may have merged or closed, and it is still the Session's work.
 */
export function linkBranchChangeRequest(found: FoundBranchChangeRequest) {
  return Effect.gen(function* () {
    // The driver that looked the branch up answered with this URL, so its host is the driver's.
    const identity = linkedChangeRequestIdentityFromUrl(found.changeRequest.url, answeredByGitHub)
    if (!identity) return
    const repository = yield* LinkedChangeRequestRepository
    const sessions = yield* repository.sessionsInWorktree(found.workingPath)
    const request = found.changeRequest
    for (const sessionId of sessions) {
      const result = yield* linkIdentity(sessionId, identity, 'branch', {
        title: request.title,
        state: request.state,
        headRef: request.headRef,
        baseRef: request.baseRef,
      })
      if (result.status === 'refused') {
        logger.info('Did not link the branch change request to a Session', {
          sessionId,
          reason: result.reason,
        })
      }
    }
  })
}

/**
 * Links the change requests a Session's shell command created (`gh pr create`, `glab mr create`,
 * `src pr create`), read from the URLs its output printed.
 */
export function linkShellCreatedChangeRequests(
  sessionId: SessionId,
  command: string,
  output: string,
) {
  return Effect.gen(function* () {
    const isGitHubHost = yield* settingsGitHubHosts()
    for (const created of changeRequestsCreatedByCommand(command, output)) {
      // Output is text any command can print. Off the hosts Settings map to GitHub, the request
      // is kept as a plain link; a later lookup by a driver names its provider.
      const identity = linkedChangeRequestIdentityOf(created, isGitHubHost)
      if (!identity) continue
      const result = yield* linkIdentity(sessionId, identity, 'shell-command')
      if (result.status === 'refused') {
        logger.info('Did not link a change request a shell command created', {
          sessionId,
          reason: result.reason,
        })
      }
    }
  })
}
