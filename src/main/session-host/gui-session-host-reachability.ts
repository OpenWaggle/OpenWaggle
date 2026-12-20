import type { SessionHostConnectionState } from '@shared/types/session-host-connection'
import { broadcastToWindows } from '../utils/broadcast'

/**
 * What tells the window it lost its Session Host: the renderer event stream failing or closing,
 * and the desktop lease heartbeat failing to reach it. A frozen Host keeps the stream's socket
 * open and sends nothing, so only the heartbeat's timeout shows that one.
 */
export type SessionHostReachabilitySource = 'event-stream' | 'desktop-heartbeat'

const CONNECTED: SessionHostConnectionState = { status: 'connected' }

const lostSources = new Set<SessionHostReachabilitySource>()
/**
 * When the current outage began: the first source lost while every source reached the Host. It
 * holds until every source reaches it again. Following the earliest source still lost moved it
 * when the first lost source came back before the other, and the notice read the moved `since`
 * as a new loss: it hid, then showed again at once, a flicker on every reconnect (QA of #663).
 */
let outageSince: number | null = null
let published: SessionHostConnectionState = CONNECTED

function currentState() {
  if (outageSince === null) return CONNECTED
  const state: SessionHostConnectionState = { status: 'unreachable', since: outageSince }
  return state
}

function publish() {
  const next = currentState()
  const unchanged =
    next.status === published.status &&
    (next.status === 'connected' ||
      (published.status === 'unreachable' && published.since === next.since))
  if (unchanged) return
  published = next
  broadcastToWindows('app:session-host-connection-changed', next)
}

/** One source says whether it reaches the Host; the window's state is unreachable while any does not. */
export function reportSessionHostReachability(
  source: SessionHostReachabilitySource,
  reachable: boolean,
  now: () => number = Date.now,
) {
  if (reachable) lostSources.delete(source)
  else lostSources.add(source)
  if (lostSources.size === 0) outageSince = null
  else outageSince ??= now()
  publish()
}

/** The window's Host connection state, for a renderer that mounted after the last change. */
export function sessionHostConnectionState() {
  return published
}

/** The window detached from its Host on purpose (quit, update): nothing is lost any more. */
export function resetSessionHostReachability() {
  lostSources.clear()
  outageSince = null
  publish()
}
