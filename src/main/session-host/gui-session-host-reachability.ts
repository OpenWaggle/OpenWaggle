import type { SessionHostConnectionState } from '@shared/types/session-host-connection'
import { broadcastToWindows } from '../utils/broadcast'

/**
 * What tells the window it lost its Session Host: the renderer event stream failing or closing,
 * and the desktop lease heartbeat failing to reach it. A frozen Host keeps the stream's socket
 * open and sends nothing, so only the heartbeat's timeout shows that one.
 */
export type SessionHostReachabilitySource = 'event-stream' | 'desktop-heartbeat'

const CONNECTED: SessionHostConnectionState = { status: 'connected' }

const lostSince = new Map<SessionHostReachabilitySource, number>()
let published: SessionHostConnectionState = CONNECTED

function currentState() {
  if (lostSince.size === 0) return CONNECTED
  const state: SessionHostConnectionState = {
    status: 'unreachable',
    since: Math.min(...lostSince.values()),
  }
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
  if (reachable) lostSince.delete(source)
  if (!reachable && !lostSince.has(source)) lostSince.set(source, now())
  publish()
}

/** The window's Host connection state, for a renderer that mounted after the last change. */
export function sessionHostConnectionState() {
  return published
}

/** The window detached from its Host on purpose (quit, update): nothing is lost any more. */
export function resetSessionHostReachability() {
  lostSince.clear()
  publish()
}
