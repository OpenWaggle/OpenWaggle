import type {
  IssueDetail,
  IssueOutcome,
  IssueRepositoryTarget,
  IssueTarget,
  IssueTrackerId,
} from '@shared/types/issue-tracker'
import { sourceControlHostKey } from '@shared/types/source-control'
import type {
  IssueAssigneesInput,
  IssueCommentUpdateInput,
  IssueCreateInput,
  IssueLabelsInput,
  IssueReactionInput,
  IssueSetStateInput,
  IssueTrackerDriver,
  IssueUpdateInput,
} from '../../ports/issue-tracker-driver'
import {
  createIssueServiceCore,
  type IssueServiceCore,
  invokeIssueDriver,
  issueHostListScope,
  issueItemScope,
  issueRepoScope,
} from './issue-tracker-service-core'
import { createIssueReadOps } from './issue-tracker-service-ops'
import { createIssueTrackerRegistry } from './issue-tracker-service-registry'

export type {
  IssueServiceChange,
  IssueServiceChangeListener,
  IssueServiceRead,
  IssueServiceReadListener,
} from './issue-tracker-service-core'

export const ISSUE_READ_TTL_MS = 10_000
export const ISSUE_CACHE_SECTION_LIMIT = 128
export const ISSUE_CACHE_SECTION_BYTES = 4 * 1024 * 1024

export interface IssueTrackerServiceOptions {
  readonly drivers: readonly IssueTrackerDriver[]
  readonly ttlMs?: number
  readonly maxEntriesPerSection?: number
  readonly maxBytesPerSection?: number
  readonly now?: () => number
}

function createIssueWriteOps(core: IssueServiceCore) {
  async function writeMutation<T>(
    target: IssueTarget,
    operation: string,
    flag: Parameters<IssueServiceCore['prepareIssue']>[2],
    run: (driver: IssueTrackerDriver) => Promise<IssueOutcome<T>> | undefined,
    reportDetail?: (value: T) => IssueDetail | null,
  ) {
    const prepared = core.prepareIssue(target, operation, flag)
    if (!('driver' in prepared)) return prepared
    const outcome = await invokeIssueDriver(prepared, target.host, operation, run)
    if (outcome.ok) {
      core.dropIssue(target)
      const detail = reportDetail ? reportDetail(outcome.value) : null
      if (detail !== null) core.emitRead({ kind: 'detail', value: detail })
      core.emitChange({
        target,
        number: target.number,
        ...(detail === null ? {} : { url: detail.url }),
        reason: 'write',
      })
    }
    return outcome
  }

  return {
    create: async (target: IssueRepositoryTarget, input: IssueCreateInput) => {
      const prepared = core.prepare(target.tracker, target.host, 'create an issue', 'create')
      if (!('driver' in prepared)) return prepared
      const outcome = await invokeIssueDriver(prepared, target.host, 'create an issue', (d) =>
        d.create?.(target, input),
      )
      if (outcome.ok) {
        core.dropRepoLists(target)
        core.emitRead({ kind: 'summary', value: outcome.value })
        core.emitChange({
          target,
          number: outcome.value.number,
          url: outcome.value.url,
          reason: 'create',
        })
      }
      return outcome
    },
    update: (target: IssueTarget, input: IssueUpdateInput) =>
      writeMutation(
        target,
        'edit an issue',
        'edit',
        (d) => d.update?.(target, input),
        (v) => v,
      ),
    setState: (target: IssueTarget, input: IssueSetStateInput) =>
      writeMutation(
        target,
        'change issue state',
        'editState',
        (d) => d.setState?.(target, input),
        (v) => v,
      ),
    comment: (target: IssueTarget, body: string) =>
      writeMutation(target, 'comment on an issue', 'comments', (d) => d.comment?.(target, body)),
    updateComment: (target: IssueTarget, input: IssueCommentUpdateInput) =>
      writeMutation(target, 'edit an issue comment', 'editComment', (d) =>
        d.updateComment?.(target, input),
      ),
    setLabels: (target: IssueTarget, input: IssueLabelsInput) =>
      writeMutation(target, 'change issue labels', 'labels', (d) => d.setLabels?.(target, input)),
    setAssignees: (target: IssueTarget, input: IssueAssigneesInput) =>
      writeMutation(target, 'change issue assignees', 'assignees', (d) =>
        d.setAssignees?.(target, input),
      ),
    setReaction: (target: IssueTarget, input: IssueReactionInput) =>
      writeMutation(target, 'react on an issue', 'reactions', (d) =>
        d.setReaction?.(target, input),
      ),
  }
}

export function createIssueTrackerService(options: IssueTrackerServiceOptions) {
  const registry = createIssueTrackerRegistry(options.drivers)
  const core = createIssueServiceCore(registry, {
    ttlMs: options.ttlMs ?? ISSUE_READ_TTL_MS,
    maxEntries: options.maxEntriesPerSection ?? ISSUE_CACHE_SECTION_LIMIT,
    maxBytes: options.maxBytesPerSection ?? ISSUE_CACHE_SECTION_BYTES,
    now: options.now ?? Date.now,
  })
  const reads = createIssueReadOps(core)
  const writes = createIssueWriteOps(core)

  return {
    registerDriver: (driver: IssueTrackerDriver) => {
      registry.register(driver)
    },
    unregisterDriver: (id: IssueTrackerId) => {
      const removed = registry.unregister(id)
      if (removed) {
        core.drop((scope) => scope.startsWith(`${id}:`) || scope.startsWith(`host:${id}:`))
      }
      return removed
    },
    capabilities: (tracker: IssueTrackerId) => registry.get(tracker)?.capabilities ?? null,
    trackers: () => registry.ids(),
    ...reads,
    ...writes,
    forget: (target: IssueTarget) => {
      const scope = issueItemScope(target)
      core.drop((candidate) => candidate === scope)
    },
    forgetRepository: (target: IssueRepositoryTarget) => {
      const scope = issueRepoScope(target)
      core.drop((candidate) => candidate === scope)
    },
    forgetHostLists: (tracker: IssueTrackerId, host: string) => {
      const hostLists = issueHostListScope(tracker, host)
      const repoPrefix = `${tracker}:${sourceControlHostKey(host)}/`
      core.drop(
        (candidate) =>
          candidate === hostLists ||
          (candidate.startsWith(repoPrefix) && candidate.endsWith('|lists')),
      )
    },
    invalidateAll: () => {
      core.drop(() => true)
    },
    onRead: core.onRead,
    onAnyChange: core.onAnyChange,
  }
}

export type IssueTrackerService = ReturnType<typeof createIssueTrackerService>
