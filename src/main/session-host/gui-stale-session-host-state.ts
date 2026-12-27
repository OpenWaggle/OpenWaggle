import type { StaleSessionHostState } from '@shared/types/session-host-restart'
import { broadcastToWindows } from '../utils/broadcast'
import type { LocalSessionHostPaths } from './local-session-paths'

/** The window's own Session Host client: this computer's Host, the one it attaches to. */
export interface GuiSessionHostClient {
  readonly paths: LocalSessionHostPaths
  readonly clientVersion: string
}

const INITIAL: StaleSessionHostState = { stale: false, restart: { state: 'idle' } }

let published = INITIAL
let client: GuiSessionHostClient | null = null

function sameState(left: StaleSessionHostState, right: StaleSessionHostState) {
  const leftMessage = 'message' in left.restart ? left.restart.message : undefined
  const rightMessage = 'message' in right.restart ? right.restart.message : undefined
  return (
    left.stale === right.stale &&
    left.restart.state === right.restart.state &&
    leftMessage === rightMessage
  )
}

/**
<<<<<<< HEAD
 * Changes what the window shows about a stale Session Host (ADR 0110) and tells every window, as
 * `gui-session-host-reachability.ts` does for the unreachable card.
=======
 * Changes what the window shows about a stale Session Host (ADR 0110) and tells every window, as
 * `gui-session-host-reachability.ts` does for the unreachable banner.
>>>>>>> ow/707-stale-session-host-window
 */
export function updateStaleSessionHostState(patch: Partial<StaleSessionHostState>) {
  const next: StaleSessionHostState = { ...published, ...patch }
  if (sameState(next, published)) return
  published = next
  broadcastToWindows('app:stale-session-host-changed', next)
}

/** The state for a window that mounted after the last change. */
export function staleSessionHostState() {
  return published
}

/** The client the window attaches to its Host with, once its startup prepared one. */
export function setGuiSessionHostClient(next: GuiSessionHostClient | null) {
  client = next
}

export function guiSessionHostClient() {
  return client
}
