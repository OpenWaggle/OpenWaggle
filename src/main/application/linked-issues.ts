import { LINKED_ISSUE_SUMMARY_MAX_SESSIONS } from '@shared/types/linked-issue'
import type { SessionId } from '@shared/types/brand'
import type { IssueLinkedSessions } from '@shared/types/issue-page'
import {
  type LinkedIssue,
  type LinkedIssueGlyph,
  type LinkedIssueIdentity,
  type LinkedIssueSnapshot,
  type LinkedIssueSource,
  type LinkedIssueSummaries,
  type LinkedIssueTarget,
  type LinkIssueResult,
  MAX_SESSION_ISSUE_LINKS,
  type SessionLinkedIssueSummary,
  type UnlinkIssueResult,
} from '@shared/types/linked-issue'
import { sourceControlHostKey } from '@shared/types/source-control'
import {
  isKnownIssueHost,
  type IssueHostTrackerTest,
  linkedIssueIdentityOf,
  linkedIssueKey,
} from '@shared/utils/issue-url'
import { sourceControlHostName } from '@shared/utils/change-request-url'
import * as Effect from 'effect/Effect'
import {
  LinkedIssueRepository,
  type LinkedIssueSnapshotPatch,
} from '../ports/linked-issue-repository'
import { sourceControlSettingsAccess } from '../services/source-control/source-control-runtime'
import { publishSessionHostEvent } from '../session-host/session-host-events'

function publishIssueLinksChanged(sessionId: SessionId) {
  publishSessionHostEvent({ kind: 'session-issues-changed', sessionId })
}

type IssueLinkedListener = (identity: LinkedIssueIdentity) => void
const linkedListeners = new Set<IssueLinkedListener>()

export function onIssueLinked(listener: IssueLinkedListener) {
  linkedListeners.add(listener)
  return () => {
    linkedListeners.delete(listener)
  }
}

function refused(reason: Extract<LinkIssueResult, { status: 'refused' }>['reason']) {
  const messages = {
    'invalid-url': 'Paste the web address of an issue.',
    'session-not-found': 'This session no longer exists.',
    'limit-reached': `This session already has ${MAX_SESSION_ISSUE_LINKS} linked issues. Unlink one to link another.`,
  } as const
  const result: LinkIssueResult = { status: 'refused', reason, message: messages[reason] }
  return result
}

/** Which tracker a host's issue address belongs to, by the person's Settings and what was detected. */
export function settingsIssueHostTest() {
  return Effect.promise(() => sourceControlSettingsAccess().read()).pipe(
    Effect.map((settings) => {
      const userChoices = settings.sourceControlHostProviders
      const detected = settings.sourceControlDetectedHostProviders
      const test: IssueHostTrackerTest = (host: string) => {
        const key = sourceControlHostKey(host)
        const bare = sourceControlHostName(key)
        const chosen = userChoices[bare] ?? userChoices[key]
        if (chosen !== undefined) return chosen === 'unsupported' ? null : chosen
        const found = detected[bare] ?? detected[key]
        if (found !== undefined) return found
        return isKnownIssueHost(bare)
      }
      return test
    }),
  )
}

export function linkIssue(
  sessionId: SessionId,
  target: LinkedIssueTarget,
  source: LinkedIssueSource,
  snapshot?: LinkedIssueSnapshotPatch,
) {
  return Effect.gen(function* () {
    const hostTest = yield* settingsIssueHostTest()
    const identity = linkedIssueIdentityOf(target, hostTest)
    if (!identity) return refused('invalid-url')
    const repository = yield* LinkedIssueRepository
    const outcome = yield* repository.upsert({
      sessionId,
      identity,
      source,
      now: Date.now(),
      ...(snapshot === undefined ? {} : { snapshot }),
    })
    if (outcome.status === 'linked') {
      if (outcome.changed) {
        publishIssueLinksChanged(sessionId)
        for (const listener of linkedListeners) listener(identity)
      }
      const result: LinkIssueResult = {
        status: outcome.changed ? 'linked' : 'unchanged',
        link: outcome.link,
      }
      return result
    }
    if (outcome.status === 'dismissed') {
      return { status: 'dismissed' } satisfies LinkIssueResult
    }
    return refused(outcome.status)
  })
}

export function unlinkIssue(sessionId: SessionId, target: LinkedIssueTarget) {
  return Effect.gen(function* () {
    const hostTest = yield* settingsIssueHostTest()
    const identity = linkedIssueIdentityOf(target, hostTest)
    if (!identity) return { status: 'not-linked' } satisfies UnlinkIssueResult
    const repository = yield* LinkedIssueRepository
    const dismissed = yield* repository.dismiss({
      sessionId,
      key: linkedIssueKey(identity),
      now: Date.now(),
    })
    if (!dismissed) return { status: 'not-linked' } satisfies UnlinkIssueResult
    publishIssueLinksChanged(sessionId)
    return { status: 'unlinked' } satisfies UnlinkIssueResult
  })
}

export function listSessionLinkedIssues(sessionId: SessionId) {
  return LinkedIssueRepository.pipe(
    Effect.flatMap((repository) => repository.listForSession(sessionId)),
  )
}

function glyphOf(link: LinkedIssue) {
  const { owner, repository } = link.identity
  const glyph: LinkedIssueGlyph = {
    key: link.key,
    url: link.identity.url,
    tracker: link.identity.tracker,
    repository: owner !== null && repository !== null ? `${owner}/${repository}` : null,
    number: link.identity.number,
    title: link.snapshot?.title ?? null,
    state: link.snapshot?.state ?? null,
    stateReason: link.snapshot?.stateReason ?? null,
    commentCount: link.snapshot?.commentCount ?? null,
  }
  return glyph
}

function mainIssueOf(links: readonly LinkedIssue[]) {
  const open = links.find((link) => link.snapshot?.state !== 'closed')
  return open ?? links[0] ?? null
}

export function listLinkedIssueSummaries(
  sessionIds: readonly SessionId[] | null,
  afterRead?: (links: readonly LinkedIssue[]) => void,
) {
  return Effect.gen(function* () {
    if (sessionIds?.length === 0) {
      return { summaries: [], truncated: false } satisfies LinkedIssueSummaries
    }
    const repository = yield* LinkedIssueRepository
    const links = yield* repository.listForSessions(sessionIds)
    afterRead?.(links)
    const bySession = new Map<SessionId, LinkedIssue[]>()
    for (const link of links) {
      const list = bySession.get(link.sessionId) ?? []
      list.push(link)
      bySession.set(link.sessionId, list)
    }
    const truncated = sessionIds === null && bySession.size > LINKED_ISSUE_SUMMARY_MAX_SESSIONS
    const summaries: SessionLinkedIssueSummary[] = [...bySession]
      .slice(0, LINKED_ISSUE_SUMMARY_MAX_SESSIONS)
      .flatMap(([sessionId, sessionLinks]) => {
        const main = mainIssueOf(sessionLinks)
        if (main === null) return []
        return [{ sessionId, issues: sessionLinks.map(glyphOf), mainKey: main.key }]
      })
    return { summaries, truncated } satisfies LinkedIssueSummaries
  })
}

export function updateLinkedIssueSnapshot(
  identity: LinkedIssueIdentity,
  snapshot: LinkedIssueSnapshot,
) {
  return Effect.gen(function* () {
    const repository = yield* LinkedIssueRepository
    const changed = yield* repository.updateSnapshot({
      key: linkedIssueKey(identity),
      snapshot,
    })
    for (const sessionId of changed) publishIssueLinksChanged(sessionId)
    return changed
  })
}

export function listIssueLinkedSessions(keys: readonly string[]) {
  return LinkedIssueRepository.pipe(
    Effect.flatMap((repository) => repository.sessionsLinking(keys)),
    Effect.map((byKey) => {
      const result: IssueLinkedSessions = { byKey }
      return result
    }),
  )
}
