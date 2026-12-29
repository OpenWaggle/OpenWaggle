import type { IssueFailureCode, IssueOutcome, IssueTarget } from '@shared/types/issue-tracker'
import type {
  LinkedIssue,
  LinkedIssueIdentity,
  LinkedIssueSnapshot,
} from '@shared/types/linked-issue'
import { sourceControlHostKey } from '@shared/types/source-control'
import { sourceControlHostName } from '@shared/utils/change-request-url'
import {
  isKnownIssueHost,
  issueWebUrl,
  linkedIssueIdentityFromUrl,
  linkedIssueKey,
} from '@shared/utils/issue-url'
import * as Effect from 'effect/Effect'
import { createLogger } from '../logger'
import type { LinkedIssueRepository } from '../ports/linked-issue-repository'
import {
  installAgentIssueLinker,
  installIssueNoticeListener,
} from '../services/source-control/found-issue-listener'
import { issueTrackerService } from '../services/source-control/issue-tracker-service-runtime'
import { sourceControlSettingsAccess } from '../services/source-control/source-control-runtime'
import { publishSessionHostEvent } from '../session-host/session-host-events'
import { SessionId } from '@shared/types/brand'
import {
  linkIssue,
  listIssueLinkedSessions,
  onIssueLinked,
  updateLinkedIssueSnapshot,
} from './linked-issues'

const logger = createLogger('linked-issues')

export const ISSUE_LINK_REFRESH_STALE_MS = 5 * 60_000
const MAX_CONCURRENT_REFRESHES = 2
const MAX_QUEUED_REFRESHES = 50
const MAX_UNREAD_PER_SUMMARIES = 4
const REFRESH_SPACING_MS = 60_000
const HOST_REST_MS = 5 * 60_000
const REMEMBERED_ATTEMPTS = 512

const HOST_REST_CODES: ReadonlySet<IssueFailureCode> = new Set([
  'unsupported',
  'not-authenticated',
  'cli-missing',
])

export function issueLinkReadTarget(identity: LinkedIssueIdentity) {
  const { tracker, host, owner, repository, number } = identity
  if (
    tracker === null ||
    host === null ||
    owner === null ||
    repository === null ||
    number === null
  ) {
    return null
  }
  const target: IssueTarget = { tracker, host, owner, repository, number }
  return target
}

function linkNeedsRead(link: LinkedIssue, now: number) {
  const { snapshot } = link
  if (snapshot === null) return true
  if (snapshot.state === 'closed') return false
  return now - snapshot.readAt >= ISSUE_LINK_REFRESH_STALE_MS
}

interface QueuedRead {
  readonly key: string
  readonly hostKey: string
  readonly target: IssueTarget
}

export function createLinkedIssueRefresher(deps: {
  readonly read: (target: IssueTarget) => Promise<IssueOutcome<unknown>>
  readonly now: () => number
}) {
  const pending = new Set<string>()
  const queue: QueuedRead[] = []
  const attempts = new Map<string, number>()
  const restingHosts = new Map<string, number>()
  let running = 0

  function rememberAttempt(key: string, at: number) {
    attempts.delete(key)
    attempts.set(key, at)
    while (attempts.size > REMEMBERED_ATTEMPTS) {
      const oldest = attempts.keys().next()
      if (oldest.done) break
      attempts.delete(oldest.value)
    }
  }

  function noteOutcome(hostKey: string, outcome: IssueOutcome<unknown>) {
    if (outcome.ok) return
    if (outcome.code === 'rate-limited') {
      restingHosts.set(hostKey, outcome.retryAt ?? deps.now() + HOST_REST_MS)
      return
    }
    if (HOST_REST_CODES.has(outcome.code)) {
      restingHosts.set(hostKey, deps.now() + HOST_REST_MS)
    }
  }

  function pump() {
    while (running < MAX_CONCURRENT_REFRESHES) {
      const next = queue.shift()
      if (next === undefined) break
      running += 1
      rememberAttempt(next.key, deps.now())
      void Promise.resolve()
        .then(() => deps.read(next.target))
        .then(
          (outcome) => noteOutcome(next.hostKey, outcome),
          (error: unknown) => logger.warn('Could not read a linked issue', { error }),
        )
        .finally(() => {
          running -= 1
          pending.delete(next.key)
          pump()
        })
    }
  }

  function request(identity: LinkedIssueIdentity, force = false) {
    const target = issueLinkReadTarget(identity)
    if (target === null) return false
    const key = linkedIssueKey(identity)
    const now = deps.now()
    const lastAttempt = attempts.get(key)
    if (
      pending.has(key) ||
      (!force && lastAttempt !== undefined && now - lastAttempt < REFRESH_SPACING_MS)
    ) {
      return false
    }
    const hostKey = `${target.tracker}:${sourceControlHostKey(target.host)}`
    if ((restingHosts.get(hostKey) ?? 0) > now || queue.length >= MAX_QUEUED_REFRESHES) {
      return false
    }
    pending.add(key)
    queue.push({ key, hostKey, target })
    pump()
    return true
  }

  return {
    request,
    refreshListed: (links: readonly LinkedIssue[]) => {
      const now = deps.now()
      for (const link of links) if (linkNeedsRead(link, now)) request(link.identity)
    },
    refreshUnread: (links: readonly LinkedIssue[]) => {
      let asked = 0
      for (const link of links) {
        if (asked >= MAX_UNREAD_PER_SUMMARIES) break
        if (link.snapshot === null && request(link.identity)) asked += 1
      }
    },
  }
}

type LinkedIssueRefresher = ReturnType<typeof createLinkedIssueRefresher>
let active: LinkedIssueRefresher | null = null

export function refreshListedLinkedIssues(links: readonly LinkedIssue[]) {
  const refresher = active
  if (refresher !== null && links.length > 0) setImmediate(() => refresher.refreshListed(links))
}

export function refreshUnreadLinkedIssues(links: readonly LinkedIssue[]) {
  const refresher = active
  if (refresher !== null && links.length > 0) setImmediate(() => refresher.refreshUnread(links))
}

function snapshotFromIssue(
  issue: {
    readonly title: string
    readonly state: 'open' | 'closed'
    readonly stateReason: 'completed' | 'not-planned' | 'reopened' | null
    readonly labels: readonly { readonly name: string; readonly color: string | null }[]
    readonly commentCount: number
    readonly updatedAt: string
  },
  now: number,
) {
  const parsedUpdated = Date.parse(issue.updatedAt)
  const snapshot: LinkedIssueSnapshot = {
    title: issue.title,
    state: issue.state,
    stateReason: issue.stateReason,
    labels: issue.labels.map((label) => ({ name: label.name, color: label.color })),
    commentCount: issue.commentCount,
    updatedAt: Number.isNaN(parsedUpdated) ? null : parsedUpdated,
    readAt: now,
  }
  return snapshot
}

async function isTrustedIssueHostTarget(target: IssueTarget) {
  const settings = await sourceControlSettingsAccess().read()
  const key = sourceControlHostKey(target.host)
  const bare = sourceControlHostName(key)
  const chosen =
    settings.sourceControlHostProviders[bare] ?? settings.sourceControlHostProviders[key]
  if (chosen !== undefined) return chosen !== 'unsupported' && chosen === target.tracker
  const detected =
    settings.sourceControlDetectedHostProviders[bare] ??
    settings.sourceControlDetectedHostProviders[key]
  if (detected !== undefined) return detected === target.tracker
  return isKnownIssueHost(bare) === target.tracker
}

export const installLinkedIssueRefresh = Effect.gen(function* () {
  const runFork = Effect.runForkWith(yield* Effect.context<LinkedIssueRepository>())
  const runPromise = Effect.runPromiseWith(yield* Effect.context<LinkedIssueRepository>())

  const refresher = createLinkedIssueRefresher({
    read: async (target) => {
      if (!(await isTrustedIssueHostTarget(target))) {
        return {
          ok: false,
          code: 'unsupported',
          message: `OpenWaggle will not contact unconfigured host ${target.host}.`,
        }
      }
      return issueTrackerService().use((service) => service.detail({ ...target, background: true }))
    },
    now: () => Date.now(),
  })
  active = refresher

  const releaseLinked = onIssueLinked((identity) => {
    setImmediate(() => refresher.request(identity))
  })

  const recentlyReadKeys = new Set<string>()
  const releaseNotices = installIssueNoticeListener((notice) => {
    if (notice.kind === 'read') {
      const value = notice.read.value
      const identity = linkedIssueIdentityFromUrl(value.url, () => value.tracker)
      if (identity !== null) {
        const key = linkedIssueKey(identity)
        recentlyReadKeys.add(key)
        setImmediate(() => recentlyReadKeys.delete(key))
        const snapshot = snapshotFromIssue(value, Date.now())
        setImmediate(() => runFork(updateLinkedIssueSnapshot(identity, snapshot)))
      }
      return
    }
    const { target, number, reason } = notice.change
    const url = notice.change.url ?? issueWebUrl(target, number)
    const identity = linkedIssueIdentityFromUrl(url, () => target.tracker)
    if (identity !== null) {
      const key = linkedIssueKey(identity)
      publishSessionHostEvent({
        kind: 'issues-changed',
        key,
        url: identity.url,
        change: reason === 'create' ? 'create' : reason === 'write' ? 'write' : 'read',
      })
      if (reason === 'write' && !recentlyReadKeys.has(key)) {
        setImmediate(() => {
          void runPromise(listIssueLinkedSessions([key]))
            .then(({ byKey }) => {
              if ((byKey[key]?.length ?? 0) > 0) refresher.request(identity, true)
            })
            .catch(() => undefined)
        })
      }
    }
  })

  const releaseAgentLinker = installAgentIssueLinker((sessionId, target) =>
    runPromise(linkIssue(SessionId(sessionId), target, 'agent-tool')),
  )

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      releaseLinked()
      releaseNotices()
      releaseAgentLinker()
      if (active === refresher) active = null
    }),
  )
})
