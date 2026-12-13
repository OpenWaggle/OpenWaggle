import type { SessionId } from '@shared/types/brand'

/**
 * One source for a Session's tree and workspace (B5). A tree refresh for the Session the view
 * shows reads that workspace (whose tree it carries) with the same selection, and
 * identical reads issued while one is in flight share a single trailing read rather than each
 * moving the payload again. A read that started before a change still runs again after it, so a
 * refresh never returns state older than the change that asked for it.
 */
export interface WorkspaceFlight {
  readonly key: string
  readonly sessionId: SessionId
  readonly promise: Promise<void>
  /** Calls in the task that started the read join it; later ones wait for a trailing read. */
  joinable: boolean
  trailing: Promise<void> | null
  /**
   * Set once another read replaces this one or the view shows no Session: its trailing read is
   * then dropped, since it would read for a view that has moved on (#547).
   */
  superseded: boolean
  /** The flight that replaced this one; null when none did (the view shows no Session). */
  successor: WorkspaceFlight | null
}

/** A flight that calls in the starting task join; it stops taking joiners a microtask later. */
export function startedFlight(key: string, sessionId: SessionId, promise: Promise<void>) {
  const flight: WorkspaceFlight = {
    key,
    sessionId,
    promise,
    joinable: true,
    trailing: null,
    superseded: false,
    successor: null,
  }
  queueMicrotask(() => {
    flight.joinable = false
  })
  return flight
}

/** Marks a flight that is no longer the current one, and returns the next current flight. */
export function supersede(flight: WorkspaceFlight | null, next: WorkspaceFlight | null) {
  if (flight && flight !== next) {
    flight.superseded = true
    flight.successor = next
  }
  return next
}

/**
 * What a dropped trailing read waits on instead: the read that replaced its flight when that one
 * reads the same Session (another selection, a further page), which started after the change the
 * trailing read was for. Otherwise nothing: the view left that Session, and the read now current
 * is another Session's.
 */
function successorRead(flight: WorkspaceFlight) {
  const successor = flight.successor
  return successor?.sessionId === flight.sessionId ? successor.promise : Promise.resolve()
}

/**
 * Joins a matching flight, waits on it for a trailing read, or starts a new one. The trailing read
 * runs only while its flight is still current.
 */
export function joinOrStart(
  flight: WorkspaceFlight | null,
  key: string,
  start: () => Promise<void>,
) {
  if (flight?.key !== key) return start()
  if (flight.joinable) return flight.promise
  const again = () => (flight.superseded ? successorRead(flight) : start())
  flight.trailing ??= flight.promise.then(again, again)
  return flight.trailing
}
