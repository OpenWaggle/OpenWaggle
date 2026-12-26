import * as Effect from 'effect/Effect'
import {
  ChangeRequestWatchRepository,
  type StoredChangeRequestWatch,
} from '../ports/change-request-watch-repository'

/*
 * The live events of watched requests (ADR 0109). A host whose driver has them (TanStack Source)
 * is followed for every request a watch still reads: each poller pass holds the request's stream
 * open for `holdMs`, so it closes within that once no watch reads it. An event makes the next
 * pass, which the installer starts at once, read the request whatever its next read.
 */

/** The request a watch reads, when OpenWaggle has a driver for its host. */
export function readTarget(watch: StoredChangeRequestWatch) {
  const { identity } = watch
  if (
    identity.provider === null ||
    identity.host === null ||
    identity.owner === null ||
    identity.repository === null ||
    identity.number === null
  ) {
    return null
  }
  return {
    repository: {
      provider: identity.provider,
      host: identity.host,
      owner: identity.owner,
      repository: identity.repository,
    },
    number: identity.number,
  }
}

type WatchedRequest = NonNullable<ReturnType<typeof readTarget>>

/** One request as the host's events name it: provider, host, repository and number. */
export function requestKey(request: {
  readonly repository: Omit<WatchedRequest['repository'], 'provider'> & {
    readonly provider: string
  }
  readonly number: number
}) {
  const { repository } = request
  return `${repository.provider}\u0000${repository.host}\u0000${repository.owner}/${repository.repository}#${request.number}`
}

/** Keeps a request's live events open for `ms` more (the change-request service's hold). */
export type HoldLiveEvents = (target: WatchedRequest, ms: number) => void

/** The watches with work, and those an event made ready that are not among them already. */
export function withWatches(
  working: readonly StoredChangeRequestWatch[],
  ready: readonly StoredChangeRequestWatch[],
) {
  const listed = new Set(working.map((watch) => `${watch.sessionId}\u0000${watch.key}`))
  return [
    ...working,
    ...ready.filter((watch) => !listed.has(`${watch.sessionId}\u0000${watch.key}`)),
  ]
}

export function groupByRequest(watches: readonly StoredChangeRequestWatch[]) {
  const groups = new Map<string, StoredChangeRequestWatch[]>()
  for (const watch of watches) {
    const group = groups.get(watch.key) ?? []
    group.push(watch)
    groups.set(watch.key, group)
  }
  return groups
}

export function createWatchLiveEvents(holdLiveEvents: HoldLiveEvents | undefined, holdMs: number) {
  /** Requests the host said changed since the last pass, read in the next whatever their time. */
  const eventDue = new Set<string>()

  /**
   * Holds open the live events of every request a watch still reads, and answers the watches of
   * those the host said changed since the last pass, to read now whatever their next read.
   */
  const followWatched = Effect.gen(function* () {
    const changed = new Set(eventDue)
    eventDue.clear()
    if (holdLiveEvents === undefined && changed.size === 0) return { changed, ready: [] }
    const repository = yield* ChangeRequestWatchRepository
    const ready: StoredChangeRequestWatch[] = []
    for (const group of groupByRequest(yield* repository.listReading()).values()) {
      const request = group[0] === undefined ? null : readTarget(group[0])
      if (request === null) continue
      holdLiveEvents?.(request, holdMs)
      if (changed.has(requestKey(request))) ready.push(...group)
    }
    return { changed, ready }
  })

  /**
   * The host said a request changed: its watches read it in the next pass, which the caller starts
   * at once. A request no watch reads is ignored there.
   */
  const readNow = (change: Parameters<typeof requestKey>[0]) => {
    eventDue.add(requestKey(change))
  }

  return { followWatched, readNow }
}
