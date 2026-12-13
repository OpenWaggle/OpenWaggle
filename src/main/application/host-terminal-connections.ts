import type { TerminalSurfaceId } from '@shared/types/terminal'
import { terminalSurfaceIdOf } from '../ports/terminal-event-sink'
import { createLogger } from '../logger'
import type { HostMachineConnection } from './host-machine-connection'

const logger = createLogger('host-terminal-connections')

/**
 * How long the Host keeps terminals after the last desktop app left without quitting (ADR 0079).
 * An app reopened in that time gets each terminal back, still running, with its scrollback.
 */
export const TERMINAL_ORPHAN_GRACE_MS = 10 * 60 * 1000

export interface HostTerminalConnectionsDependencies {
  readonly detachSurface: (surfaceId: TerminalSurfaceId) => Promise<void>
  readonly hasLiveTerminals: () => boolean
  /** Closes every terminal and keeps its history. */
  readonly closeOrphanedTerminals: () => Promise<void>
  /** Keeps the Host running through the grace; null when it is stopping anyway. */
  readonly holdHost: () => (() => void) | null
  readonly graceMs?: number
}

interface TrackedConnection {
  readonly pageSurfaces: Set<string>
}

/**
 * The desktop connections that use terminals. A page's attachment ends with its connection, and
 * when the last connection goes while shells still run, the grace starts: the terminals stay
 * until an app comes back or the grace ends, then close with their history kept.
 */
export function makeHostTerminalConnections(deps: HostTerminalConnectionsDependencies) {
  const connections = new Map<string, TrackedConnection>()
  let grace: {
    readonly timer: ReturnType<typeof setTimeout>
    readonly release: () => void
  } | null = null

  const endGrace = () => {
    if (!grace) return
    clearTimeout(grace.timer)
    grace.release()
    grace = null
  }

  const startGrace = () => {
    if (grace || !deps.hasLiveTerminals()) return
    const release = deps.holdHost() ?? (() => undefined)
    const timer = setTimeout(() => {
      grace = null
      logger.info('Closing terminals no desktop app came back for')
      void deps
        .closeOrphanedTerminals()
        .catch((error: unknown) => {
          logger.warn('Closing terminals after the reattach grace failed', {
            error: error instanceof Error ? error.message : String(error),
          })
        })
        .finally(release)
    }, deps.graceMs ?? TERMINAL_ORPHAN_GRACE_MS)
    // The grace holds the Host through its liveness owner, never through the event loop: a Host
    // that stops meanwhile closes its terminals in its drain.
    timer.unref?.()
    grace = { timer, release }
  }

  const closed = (connectionId: string) => {
    const tracked = connections.get(connectionId)
    if (!tracked) return
    connections.delete(connectionId)
    const detached = [...tracked.pageSurfaces].map((pageSurface) =>
      deps.detachSurface(terminalSurfaceIdOf(connectionId, pageSurface)).catch((error: unknown) => {
        logger.warn('Terminal surface cleanup after a lost connection failed', {
          error: error instanceof Error ? error.message : String(error),
        })
      }),
    )
    void Promise.all(detached).then(() => {
      if (connections.size === 0) startGrace()
    })
  }

  return {
    /** A desktop connection sent a terminal request: it watches terminals until it closes. */
    track(connection: HostMachineConnection) {
      endGrace()
      if (connections.has(connection.connectionId)) return
      connections.set(connection.connectionId, { pageSurfaces: new Set() })
      connection.onClose(() => closed(connection.connectionId))
    },
    /** A page of that connection attached a terminal; it detaches when the connection closes. */
    pageAttached(connection: HostMachineConnection, pageSurface: string) {
      connections.get(connection.connectionId)?.pageSurfaces.add(pageSurface)
    },
    /** The page detached everything it watched itself. */
    pageDetached(connection: HostMachineConnection, pageSurface: string) {
      connections.get(connection.connectionId)?.pageSurfaces.delete(pageSurface)
    },
    /** Whether the reattach grace is running. */
    inGrace: () => grace !== null,
  }
}

export type HostTerminalConnections = ReturnType<typeof makeHostTerminalConnections>
