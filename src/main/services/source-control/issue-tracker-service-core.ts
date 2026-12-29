import type {
  IssueDetail,
  IssueOutcome,
  IssueRepositoryTarget,
  IssueSummary,
  IssueTarget,
  IssueTrackerId,
} from '@shared/types/issue-tracker'
import { sourceControlHostKey } from '@shared/types/source-control'
import type { IssueTrackerDriver } from '../../ports/issue-tracker-driver'
import {
  type ChangeRequestReadCache,
  type ChangeRequestReadCacheOptions,
  createChangeRequestReadCache,
  settledOutcome,
} from './change-request-service-cache'
import {
  type IssueCapabilityFlag,
  type IssueTrackerRegistry,
  invalidIssueTargetFailure,
  noIssueDriverFailure,
  type RegisteredIssueTrackerDriver,
  unsupportedIssueFailure,
} from './issue-tracker-service-registry'

export interface IssueServiceChange {
  readonly target: IssueRepositoryTarget
  readonly number: number
  readonly url?: string
  readonly reason: 'write' | 'create' | 'read-changed' | 'invalidated'
}

export type IssueServiceRead =
  | { readonly kind: 'detail'; readonly value: IssueDetail }
  | { readonly kind: 'summary'; readonly value: IssueSummary }

export type IssueServiceChangeListener = (change: IssueServiceChange) => void
export type IssueServiceReadListener = (read: IssueServiceRead) => void

export function issueRepoScope(target: IssueRepositoryTarget) {
  return `${target.tracker}:${sourceControlHostKey(target.host)}/${target.owner.toLowerCase()}/${target.repository.toLowerCase()}`
}

export function issueItemScope(target: IssueTarget) {
  return `${issueRepoScope(target)}#${target.number}`
}

export function issueRepoListScope(target: IssueRepositoryTarget) {
  return `${issueRepoScope(target)}|lists`
}

export function issueHostListScope(tracker: IssueTrackerId, host: string) {
  return `host:${tracker}:${sourceControlHostKey(host)}`
}

export function issueSectionKey(scope: string, section: string, params: readonly unknown[] = []) {
  return `${scope}|${section}|${JSON.stringify(params)}`
}

export function issueVersion(value: IssueSummary) {
  return [
    value.updatedAt,
    value.state,
    value.stateReason ?? '',
    value.title,
    String(value.commentCount),
    value.labels.map((label) => label.name).join(','),
  ].join('|')
}

function isIssueNumber(value: number) {
  return Number.isSafeInteger(value) && value > 0
}

export function invokeIssueDriver<T>(
  registered: RegisteredIssueTrackerDriver,
  host: string,
  operation: string,
  call: (driver: IssueTrackerDriver) => Promise<IssueOutcome<T>> | undefined,
) {
  return settledOutcome(
    () => call(registered.driver) ?? Promise.resolve(unsupportedIssueFailure(host, operation)),
  )
}

export function createIssueServiceCore(
  registry: IssueTrackerRegistry,
  cacheOptions: ChangeRequestReadCacheOptions,
) {
  const droppers: ((matches: (scope: string) => boolean) => void)[] = []
  const changeListeners = new Set<IssueServiceChangeListener>()
  const readListeners = new Set<IssueServiceReadListener>()

  function sectionCache<T>(versionOf: ((value: T) => string | null) | null = null) {
    const cache: ChangeRequestReadCache<T> = createChangeRequestReadCache<T>(
      cacheOptions,
      versionOf,
    )
    droppers.push(cache.drop)
    return cache
  }

  function drop(matches: (scope: string) => boolean) {
    for (const dropFrom of droppers) dropFrom(matches)
  }

  function dropIssue(target: IssueTarget) {
    const scope = issueItemScope(target)
    const lists = issueRepoListScope(target)
    const hostLists = issueHostListScope(target.tracker, target.host)
    drop((candidate) => candidate === scope || candidate === lists || candidate === hostLists)
  }

  function dropRepoLists(target: IssueRepositoryTarget) {
    const lists = issueRepoListScope(target)
    const hostLists = issueHostListScope(target.tracker, target.host)
    drop((candidate) => candidate === lists || candidate === hostLists)
  }

  function emitChange(change: IssueServiceChange) {
    for (const listener of [...changeListeners]) {
      try {
        listener(change)
      } catch {
        // Isolate listeners.
      }
    }
  }

  function emitRead(read: IssueServiceRead) {
    for (const listener of [...readListeners]) {
      try {
        listener(read)
      } catch {
        // Isolate listeners.
      }
    }
  }

  function prepare(
    tracker: IssueTrackerId,
    host: string,
    operation: string,
    flag: IssueCapabilityFlag | null,
  ) {
    const registered = registry.get(tracker)
    if (!registered) return noIssueDriverFailure(tracker, host)
    if (flag !== null && !registered.capabilities[flag]) {
      return unsupportedIssueFailure(host, operation)
    }
    return registered
  }

  function prepareIssue(target: IssueTarget, operation: string, flag: IssueCapabilityFlag | null) {
    if (!isIssueNumber(target.number)) {
      return invalidIssueTargetFailure(`"${target.number}" is not an issue number.`)
    }
    return prepare(target.tracker, target.host, operation, flag)
  }

  function readThrough<T>(
    cache: ChangeRequestReadCache<T>,
    registered: RegisteredIssueTrackerDriver,
    target: Pick<IssueRepositoryTarget, 'preparesWrite'> | null,
    request: Parameters<ChangeRequestReadCache<T>['read']>[0],
  ) {
    if (target?.preparesWrite === true || registered.driver.cachesReads === false) {
      return settledOutcome(request.load)
    }
    return cache.read(request)
  }

  return {
    registry,
    sectionCache,
    drop,
    dropIssue,
    dropRepoLists,
    emitChange,
    emitRead,
    prepare,
    prepareIssue,
    readThrough,
    onRead: (listener: IssueServiceReadListener) => {
      readListeners.add(listener)
      return () => {
        readListeners.delete(listener)
      }
    },
    onAnyChange: (listener: IssueServiceChangeListener) => {
      changeListeners.add(listener)
      return () => {
        changeListeners.delete(listener)
      }
    },
  }
}

export type IssueServiceCore = ReturnType<typeof createIssueServiceCore>
