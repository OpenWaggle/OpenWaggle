import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import { sourceControlHostKey } from '@shared/types/source-control'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import type { ChangeRequestDriver } from '../../ports/change-request-driver'
import type { ChangeRequestChangeListener } from './change-request-service-changes'
import {
  type ChangeRequestReadListener,
  createChangeRequestServiceCore,
  hostListScope,
  requestScope,
} from './change-request-service-core'
import { createLiveEventHolds } from './change-request-live-holds'
import { createChangeRequestReads } from './change-request-service-reads'
import { createChangeRequestDriverRegistry } from './change-request-service-registry'
import { createChangeRequestRepositoryReads } from './change-request-service-repository-reads'
import { createChangeRequestWrites } from './change-request-service-writes'

/*
 * The one change-request service in the Session Host (ADR 0098). The window and the agent's tools
 * both call it, so a person and an agent see the same state and a write from either refreshes
 * both. It picks the driver from a repository identity's provider, never from a hostname alone
 * (ADR 0048), and knows nothing provider-specific: a second provider is a second driver.
 */

/** How long a read is served from the cache before the driver is asked again. */
export const CHANGE_REQUEST_READ_TTL_MS = 10_000
/** The most entries one section of the cache keeps. */
export const CHANGE_REQUEST_CACHE_SECTION_LIMIT = 128
/** The most bytes of answers one section of the cache keeps. */
export const CHANGE_REQUEST_CACHE_SECTION_BYTES = 4 * 1024 * 1024

export interface ChangeRequestServiceOptions {
  readonly drivers: readonly ChangeRequestDriver[]
  readonly ttlMs?: number
  readonly maxEntriesPerSection?: number
  readonly maxBytesPerSection?: number
  readonly now?: () => number
}

/** A request named by repository and number; any working path is irrelevant to its state. */
type RequestReference = Pick<ChangeRequestTarget, 'repository' | 'number'>

export function createChangeRequestService(options: ChangeRequestServiceOptions) {
  const registry = createChangeRequestDriverRegistry(options.drivers)
  const core = createChangeRequestServiceCore(registry, {
    ttlMs: options.ttlMs ?? CHANGE_REQUEST_READ_TTL_MS,
    maxEntries: options.maxEntriesPerSection ?? CHANGE_REQUEST_CACHE_SECTION_LIMIT,
    maxBytes: options.maxBytesPerSection ?? CHANGE_REQUEST_CACHE_SECTION_BYTES,
    now: options.now ?? Date.now,
  })

  const liveHolds = createLiveEventHolds({
    follow: (target) => core.feed.subscribe(target, () => undefined),
    liveEvents: (target) =>
      registry.get(target.repository.provider)?.capabilities.liveEvents === true,
    keyOf: requestScope,
  })

  return {
    /** What a provider's driver offers, for the window to hide the rest; null without a driver. */
    capabilities: (provider: string) => registry.get(provider)?.capabilities ?? null,
    providers: () => registry.providers(),
    /** Whether a provider's driver reads a request with no checkout of its repository. */
    readsWithoutCheckout: (provider: string) => {
      const registered = registry.get(provider)
      return registered !== null && registered.driver.needsCheckout !== true
    },
    ...createChangeRequestRepositoryReads(core),
    ...createChangeRequestReads(core),
    ...createChangeRequestWrites(core),

    /** Hear about one request changing. While it has listeners, a live-events driver is followed. */
    onChange: (target: ChangeRequestTarget, listener: ChangeRequestChangeListener) =>
      core.feed.subscribe(target, listener),
    /**
     * Keep the host's live events for one request open for `ms` more, for a shown detail or a
     * watch (change-request-live-holds.ts). Nothing for a driver without live events.
     */
    holdLiveEvents: (target: ChangeRequestTarget, ms: number) => liveHolds.hold(target, ms),
    /** Hear about every request changing, for a follower of many requests. */
    onAnyChange: (listener: ChangeRequestChangeListener) => core.feed.subscribeAll(listener),
    /**
     * Hear each summary or detail a driver answers (a read, a branch lookup, a creation, an
     * action), not answers served from the cache. A listener's failure never fails the read.
     */
    onRead: (listener: ChangeRequestReadListener) => core.onRead(listener),

    /** Drop one request's cached state, after a write made outside the service. */
    invalidate: (target: RequestReference) => {
      core.dropRequest({ repository: target.repository, number: target.number })
      core.notify(target, 'invalidated')
    },
    /**
     * Drop one request's cached reads without telling anyone: the person asked to read it fresh,
     * so nothing changed yet. A read that answers differently then reports the change.
     */
    forget: (target: RequestReference) => {
      const scope = requestScope(target)
      core.drop((cached) => cached === scope)
    },
    /** Drop a host's cached lists and those of its repositories, to read them fresh. */
    forgetHostLists: (provider: string, host: string) => {
      const hostLists = hostListScope(provider, host)
      const repositories = `${provider}:${sourceControlHostKey(host)}/`
      core.drop(
        (cached) =>
          cached === hostLists || (cached.startsWith(repositories) && cached.endsWith('|lists')),
      )
    },
    /** Drop everything cached about a repository, its lists and requests included. */
    invalidateRepository: (repository: SourceControlRepositoryIdentity) => {
      core.dropRepository(repository)
    },
    /**
     * Drop everything, for example after the person signed in again, or after the credential of a
     * host changed: cached viewers, permissions and host-wide lists are keyed without the account.
     */
    invalidateAll: () => {
      core.drop(() => true)
    },
  }
}

export type ChangeRequestService = ReturnType<typeof createChangeRequestService>
