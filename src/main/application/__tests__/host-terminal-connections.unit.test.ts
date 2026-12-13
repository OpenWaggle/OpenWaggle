import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { terminalSurfaceIdOf } from '../../ports/terminal-event-sink'
import type { HostMachineConnection } from '../host-machine-connection'
import { makeHostTerminalConnections, TERMINAL_ORPHAN_GRACE_MS } from '../host-terminal-connections'

function fakeConnection(connectionId: string) {
  const listeners: (() => void)[] = []
  const connection = fromPartial<HostMachineConnection>({
    connectionId,
    onClose: (listener: () => void) => {
      listeners.push(listener)
      return () => undefined
    },
  })
  const close = () => {
    for (const listener of listeners) listener()
  }
  return { connection, close }
}

function harness(live = true) {
  const release = vi.fn()
  const deps = {
    detachSurface: vi.fn(async () => undefined),
    hasLiveTerminals: vi.fn(() => live),
    closeOrphanedTerminals: vi.fn(async () => undefined),
    holdHost: vi.fn(() => release),
  }
  return { deps, release, connections: makeHostTerminalConnections(deps) }
}

describe('Host terminal connections and the reattach grace', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('detaches the pages of a connection that closes', async () => {
    const { deps, connections } = harness()
    const app = fakeConnection('connection-1')
    connections.track(app.connection)
    connections.pageAttached(app.connection, '4.0')
    connections.pageAttached(app.connection, '4.1')
    connections.pageDetached(app.connection, '4.0')

    app.close()
    await vi.advanceTimersByTimeAsync(0)

    expect(deps.detachSurface).toHaveBeenCalledExactlyOnceWith(
      terminalSurfaceIdOf('connection-1', '4.1'),
    )
  })

  it('keeps terminals for the grace after the last app leaves uncleanly, holding the Host', async () => {
    const { deps, release, connections } = harness()
    const app = fakeConnection('connection-1')
    connections.track(app.connection)

    app.close()
    await vi.advanceTimersByTimeAsync(0)
    expect(connections.inGrace()).toBe(true)
    expect(deps.holdHost).toHaveBeenCalledOnce()

    await vi.advanceTimersByTimeAsync(TERMINAL_ORPHAN_GRACE_MS - 1)
    expect(deps.closeOrphanedTerminals).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(deps.closeOrphanedTerminals).toHaveBeenCalledOnce()
    expect(release).toHaveBeenCalledOnce()
    expect(connections.inGrace()).toBe(false)
  })

  it('ends the grace when an app comes back, so its terminals keep running', async () => {
    const { deps, release, connections } = harness()
    const first = fakeConnection('connection-1')
    connections.track(first.connection)
    first.close()
    await vi.advanceTimersByTimeAsync(0)

    connections.track(fakeConnection('connection-2').connection)
    await vi.advanceTimersByTimeAsync(TERMINAL_ORPHAN_GRACE_MS)

    expect(deps.closeOrphanedTerminals).not.toHaveBeenCalled()
    expect(release).toHaveBeenCalledOnce()
  })

  it('starts no grace while another app is attached or no shell runs', async () => {
    const attached = harness()
    const first = fakeConnection('connection-1')
    attached.connections.track(first.connection)
    attached.connections.track(fakeConnection('connection-2').connection)
    first.close()
    await vi.advanceTimersByTimeAsync(0)
    expect(attached.connections.inGrace()).toBe(false)

    const idle = harness(false)
    const only = fakeConnection('connection-3')
    idle.connections.track(only.connection)
    only.close()
    await vi.advanceTimersByTimeAsync(0)
    expect(idle.connections.inGrace()).toBe(false)
    expect(idle.deps.holdHost).not.toHaveBeenCalled()
  })
})
