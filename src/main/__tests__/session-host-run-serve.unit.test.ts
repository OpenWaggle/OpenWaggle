import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionHostDrainReason } from '../application/session-host-liveness-kinds'
import {
  SERVICE_HOST_DRAIN_RESTART_EXIT_CODE,
  SESSION_HOST_SERVICE_SWITCH,
} from '../host-main-file'
import { serveSessionHostUntilStopped } from '../session-host-serve'

const mocks = vi.hoisted(() => ({
  switches: new Set<string>(),
  stopWatching: vi.fn(),
}))

vi.mock('../host-shell/app-lifecycle', () => ({
  appLifecycle: { commandLine: { hasSwitch: (name: string) => mocks.switches.has(name) } },
}))
vi.mock('../session-host-endpoint-watch', () => ({
  stopUnawaited: (stop: () => Promise<void>) => void stop(),
  watchUnadoptableSessionHostEndpoint: () => mocks.stopWatching,
}))

const PATHS = {
  endpoint: '/tmp/openwaggle-serve/host.sock',
  endpointDirectory: '/tmp/openwaggle-serve',
}

function stoppedHost(reason: SessionHostDrainReason | null) {
  const drainReason = vi.fn(() => reason)
  return {
    drainReason,
    host: {
      liveness: { hasAcceptedClient: () => true, ownerCount: () => 1, drainReason },
      stop: async () => undefined,
      waitUntilStopped: async () => undefined,
    },
  }
}

describe('serving a started Session Host until it stops (ADR 0095)', () => {
  beforeEach(() => {
    mocks.switches.clear()
    mocks.stopWatching.mockClear()
  })

  it('exits 0 without reading the drain reason when it is not a service Host', async () => {
    const { host, drainReason } = stoppedHost('upgrade')

    expect(await serveSessionHostUntilStopped(host, PATHS)).toBe(0)

    expect(drainReason).not.toHaveBeenCalled()
    expect(mocks.stopWatching).toHaveBeenCalledOnce()
  })

  it('asks the service manager for a restart after a recovery or upgrade drain only', async () => {
    mocks.switches.add(SESSION_HOST_SERVICE_SWITCH)
    for (const [reason, exitCode] of [
      ['recovery', SERVICE_HOST_DRAIN_RESTART_EXIT_CODE],
      ['upgrade', SERVICE_HOST_DRAIN_RESTART_EXIT_CODE],
      ['stop', 0],
      [null, 0],
    ] as const) {
      const { host, drainReason } = stoppedHost(reason)

      expect(await serveSessionHostUntilStopped(host, PATHS), String(reason)).toBe(exitCode)
      expect(drainReason).toHaveBeenCalledOnce()
    }
  })
})
