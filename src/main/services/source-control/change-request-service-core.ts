import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type {
  ChangeRequestOutcome,
  ChangeRequestRepositoryTarget,
  ChangeRequestTarget,
} from '@shared/types/change-request-driver'
import { sourceControlHostKey, sourceControlRepositoryKey } from '@shared/types/source-control'
import type { ChangeRequestDriver } from '../../ports/change-request-driver'
import type {
  ChangeRequestChecks,
  ChangeRequestDetail,
  ChangeRequestSummary,
} from '@shared/types/change-request-hosted'
import {
  type ChangeRequestReadCache,
  type ChangeRequestReadCacheOptions,
  type ChangeRequestValueVersion,
  createChangeRequestReadCache,
  settledOutcome,
} from './change-request-service-cache'
import {
  type ChangeRequestChange,
  createChangeRequestChangeFeed,
} from './change-request-service-changes'
import {
  type ChangeRequestCapabilityFlag,
  type ChangeRequestDriverRegistry,
  invalidTargetFailure,
  noDriverFailure,
  type RegisteredChangeRequestDriver,
  unsupportedFailure,
} from './change-request-service-registry'

/*
 * What the change-request service's reads and writes share: driver resolution from a repository
 * identity (never a hostname alone, ADR 0048), cache scopes, and the change feed.
 */

/** One repository on one provider. Keys are lower case, so a write drops every spelling. */
export function repositoryScope(repository: SourceControlRepositoryIdentity) {
  return `${repository.provider}:${sourceControlRepositoryKey(repository)}`
}

export function requestScope(target: {
  readonly repository: SourceControlRepositoryIdentity
  readonly number: number
}) {
  return `${repositoryScope(target.repository)}#${target.number}`
}

/** A repository's lists, dropped by a write to any of its requests. */
export function repositoryListScope(repository: SourceControlRepositoryIdentity) {
  return `${repositoryScope(repository)}|lists`
}

/** A host's lists across repositories, dropped by a write to any request on the host. */
export function hostListScope(provider: string, host: string) {
  return `host:${provider}:${sourceControlHostKey(host)}`
}

/** A cache key: the scope, the section, and the arguments that shape the answer. */
export function sectionKey(scope: string, section: string, parameters: readonly unknown[] = []) {
  return `${scope}|${section}|${JSON.stringify(parameters)}`
}

function isRequestNumber(value: number) {
  return Number.isSafeInteger(value) && value > 0
}

/**
 * What a driver answered about one request: a summary or a detail, read or written, or the checks
 * on its head, which carry no URL and so name the request they were read for.
 */
export type ChangeRequestRead =
  | { readonly kind: 'summary'; readonly value: ChangeRequestSummary }
  | { readonly kind: 'detail'; readonly value: ChangeRequestDetail }
  | {
      readonly kind: 'checks'
      readonly request: Pick<ChangeRequestTarget, 'repository' | 'number'>
      readonly value: ChangeRequestChecks
    }

export type ChangeRequestReadListener = (read: ChangeRequestRead) => void

/** A summary's checks counts as one string; empty when the host gave none. */
function checksCountsVersion(counts: ChangeRequestSummary['checksCounts']) {
  return counts === undefined
    ? ''
    : `${String(counts.passed)}/${String(counts.failed)}/${String(counts.pending)}/${String(counts.total)}`
}

/**
 * The version of a summary or a detail: its last update on the host, its head, state, checks state,
 * checks counts, comment count and review decision (checks finish without moving the update time).
 * Null without an update time, as a CLI driver answers: the answers are then compared whole.
 */
export function changeRequestVersion(value: ChangeRequestSummary) {
  if (value.updatedAt === null) return null
  return [
    value.updatedAt,
    value.headCommit ?? '',
    value.state,
    value.checksState,
    checksCountsVersion(value.checksCounts),
    String(value.commentCount ?? ''),
    value.reviewDecision,
    value.mergeability,
  ].join('|')
}

/** Who hears each summary or detail a driver answers. */
function createReadFeed() {
  const listeners = new Set<ChangeRequestReadListener>()
  return {
    /** Tells every listener; never throws. */
    report: (read: ChangeRequestRead) => {
      for (const listener of [...listeners]) {
        try {
          listener(read)
        } catch {
          // A listener's failure must never fail the read that fed it.
        }
      }
    },
    listen: (listener: ChangeRequestReadListener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

/** Run one driver method; a method the driver lacks answers `unsupported`. */
function invoke<T>(
  registered: RegisteredChangeRequestDriver,
  host: string,
  operation: string,
  call: (driver: ChangeRequestDriver) => Promise<ChangeRequestOutcome<T>> | undefined,
) {
  return settledOutcome(
    () => call(registered.driver) ?? Promise.resolve(unsupportedFailure(host, operation)),
  )
}

export function createChangeRequestServiceCore(
  registry: ChangeRequestDriverRegistry,
  cacheOptions: ChangeRequestReadCacheOptions,
) {
  const droppers: ((matches: (scope: string) => boolean) => void)[] = []

  const reads = createReadFeed()

  function sectionCache<T>(versionOf: ChangeRequestValueVersion<T> | null = null) {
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

  function dropRequest(target: ChangeRequestTarget) {
    const request = requestScope(target)
    const lists = repositoryListScope(target.repository)
    const hostLists = hostListScope(target.repository.provider, target.repository.host)
    drop((scope) => scope === request || scope === lists || scope === hostLists)
  }

  /** A repository's lists and its host's, after a request in it was created. */
  function dropLists(repository: SourceControlRepositoryIdentity) {
    const lists = repositoryListScope(repository)
    const hostLists = hostListScope(repository.provider, repository.host)
    drop((scope) => scope === lists || scope === hostLists)
  }

  function dropRepository(repository: SourceControlRepositoryIdentity) {
    const prefix = repositoryScope(repository)
    const hostLists = hostListScope(repository.provider, repository.host)
    drop(
      (scope) =>
        scope === prefix ||
        scope.startsWith(`${prefix}#`) ||
        scope.startsWith(`${prefix}|`) ||
        scope === hostLists,
    )
  }

  const feed = createChangeRequestChangeFeed({
    keyOf: requestScope,
    startHostEvents: (target) => {
      const registered = registry.get(target.repository.provider)
      if (!registered?.capabilities.liveEvents || !registered.driver.subscribeEvents) return null
      try {
        return registered.driver.subscribeEvents(target, () => {
          dropRequest(target)
          notify(target, 'host-event')
        })
      } catch {
        return null
      }
    },
  })

  function notify(
    target: { readonly repository: SourceControlRepositoryIdentity; readonly number: number },
    reason: ChangeRequestChange['reason'],
    readReported = false,
  ) {
    feed.emit({
      repository: target.repository,
      number: target.number,
      reason,
      ...(readReported ? { readReported } : {}),
    })
  }

  /** The driver for a provider that offers `flag`, or the failure that says why not. */
  function prepare(
    provider: string,
    host: string,
    operation: string,
    flag: ChangeRequestCapabilityFlag | null,
  ) {
    const registered = registry.get(provider)
    if (!registered) return noDriverFailure(provider, host)
    if (flag !== null && !registered.capabilities[flag]) return unsupportedFailure(host, operation)
    return registered
  }

  function prepareRepository(
    target: ChangeRequestRepositoryTarget,
    operation: string,
    flag: ChangeRequestCapabilityFlag | null,
  ) {
    return prepare(target.repository.provider, target.repository.host, operation, flag)
  }

  function prepareRequest(
    target: ChangeRequestTarget,
    operation: string,
    flag: ChangeRequestCapabilityFlag | null,
  ) {
    if (!isRequestNumber(target.number)) {
      return invalidTargetFailure(`"${target.number}" is not a change request number.`)
    }
    return prepareRepository(target, operation, flag)
  }

  return {
    registry,
    feed,
    sectionCache,
    reportRead: reads.report,
    onRead: reads.listen,
    drop,
    dropRequest,
    dropLists,
    dropRepository,
    notify,
    prepare,
    prepareRepository,
    prepareRequest,
    invoke,
  }
}

export type ChangeRequestServiceCore = ReturnType<typeof createChangeRequestServiceCore>

/**
 * One read through a section's cache, or straight to the driver, keeping nothing, for a read that
 * prepares a write (its credential differs from a read's) and for a driver that keeps no cache,
 * so its reads go out as each CLI call did.
 */
export function readThrough<T>(
  cache: ChangeRequestReadCache<T>,
  registered: RegisteredChangeRequestDriver,
  target: ChangeRequestRepositoryTarget | null,
  request: Parameters<ChangeRequestReadCache<T>['read']>[0],
) {
  if (target?.preparesWrite === true || registered.driver.cachesReads === false) {
    return settledOutcome(request.load)
  }
  return cache.read(request)
}

export function isPrepared(
  prepared: RegisteredChangeRequestDriver | { readonly ok: false },
): prepared is RegisteredChangeRequestDriver {
  return 'driver' in prepared
}
