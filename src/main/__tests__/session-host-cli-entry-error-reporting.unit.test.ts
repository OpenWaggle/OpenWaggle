import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { overrideFileSystemInEachTest } from '../test-support/platform-file-system'

const mocks = vi.hoisted(() => {
  const order: string[] = []
  return {
    order,
    switches: new Set<string>(),
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    acquireOwnership: vi.fn(async (_path: string) => ({ release: vi.fn(async () => undefined) })),
    exit: vi.fn((_code: number) => void order.push('exit')),
    initializeRuntime: vi.fn(async () => undefined),
    initializeSettings: vi.fn(async () => void order.push('initialize-settings')),
    startErrorReporting: vi.fn(async (_process: string) => void order.push('start-reporting')),
    reportStartupFailure: vi.fn(async (_error: unknown, _context: string) => {
      order.push('report-error')
    }),
    flushErrorReporting: vi.fn(async () => void order.push('flush-reports')),
    installDesktopUiBlockers: vi.fn(),
    drainReason: vi.fn<() => 'recovery' | 'upgrade' | 'stop' | null>(() => null),
    startHost: vi.fn(async () => ({
      liveness: {
        ownerCount: () => 1,
        hasAcceptedClient: () => true,
        drainReason: () => mocks.drainReason(),
      },
      stop: vi.fn(async () => undefined),
      waitUntilStopped: vi.fn(async () => undefined),
    })),
  }
})

vi.mock('electron', () => ({
  app: {
    commandLine: {
      appendSwitch: vi.fn(),
      hasSwitch: (name: string) => mocks.switches.has(name),
      getSwitchValue: () => '',
    },
    exit: mocks.exit,
    getPath: vi.fn(() => '/tmp/openwaggle-profile'),
    getVersion: vi.fn(() => '1.0.0'),
    whenReady: vi.fn(async () => undefined),
    setActivationPolicy: vi.fn(),
    disableHardwareAcceleration: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
  },
}))
// The endpoint watch asks FileSystem whether the Host's socket still exists.
overrideFileSystemInEachTest({ exists: () => Effect.sync(() => true) })
vi.mock('../env', () => ({
  env: {},
  installLinuxSessionBusEnvironment: () => undefined,
  takeShellEnvironmentRefreshedSince: () => undefined,
}))
vi.mock('../desktop-shell-environment-process', () => ({
  installDesktopShellEnvironment: async () => undefined,
}))
vi.mock('../desktop-shell/desktop-windows', () => ({
  desktopWindows: { installWindowPolicy: mocks.installDesktopUiBlockers },
}))
vi.mock('../error-reporting', () => ({
  startErrorReporting: mocks.startErrorReporting,
  reportStartupFailure: mocks.reportStartupFailure,
  flushErrorReporting: mocks.flushErrorReporting,
}))
vi.mock('../cli-output-flush', () => ({ flushCliOutput: vi.fn(async () => undefined) }))
vi.mock('../installer-update-channel-intent', () => ({
  applyInstallerUpdateChannelIntent: vi.fn(async () => null),
}))
vi.mock('../session-data', () => ({ configureAppStoragePaths: vi.fn() }))
vi.mock('../usage-statistics/usage-statistics-recorder')
vi.mock('../logger', () => ({
  SESSION_HOST_LOG_FILE_STEM: 'openwaggle-host',
  createLogger: () => mocks.logger,
  initFileLogger: vi.fn(async () => undefined),
  drainFileLogger: vi.fn(async () => undefined),
}))
vi.mock('../session-host/legacy-session-writer-fence', () => ({
  withLegacySessionWriterFence: (operation: () => Promise<unknown>) => operation(),
}))
vi.mock('../session-host/local-session-paths', () => ({
  prepareLocalSessionHostPaths: vi.fn(async (paths: object) => paths),
  rotateLocalSessionHostEndpoint: vi.fn(async (paths: object) => paths),
  resolveLocalSessionHostPaths: vi.fn(() => ({
    legacyDatabasePath: '/tmp/openwaggle-profile/legacy.sqlite',
    databasePath: '/tmp/openwaggle-profile/session-host.sqlite',
    recoveryDatabasePath: '/tmp/openwaggle-profile/recovery.sqlite',
    endpoint: '/tmp/openwaggle-profile/session-host.sock',
    endpointDirectory: null,
  })),
}))
vi.mock('../session-host/session-host-cutover', () => ({
  sessionHostTargetExists: vi.fn(async () => true),
  sessionHostSourceExists: vi.fn(async () => false),
  runSessionHostCutover: vi.fn(async () => undefined),
}))
vi.mock('../session-host/session-host-ownership', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../session-host/session-host-ownership')>()),
  acquireSessionHostOwnership: mocks.acquireOwnership,
}))
vi.mock('../session-host/session-host-bootstrap', () => ({ startAppSessionHost: mocks.startHost }))
vi.mock('../runtime', () => ({
  initializeAppRuntime: mocks.initializeRuntime,
  disposeAppRuntime: vi.fn(async () => undefined),
  runAppEffect: vi.fn(),
  startSessionHostOwnedServices: vi.fn(),
  startSessionHostServicesAfterListening: vi.fn(),
  stopSessionHostOwnedServices: vi.fn(),
}))
vi.mock('../store/settings', () => ({ initializeSettingsStore: mocks.initializeSettings }))

import {
  SERVICE_HOST_DRAIN_RESTART_EXIT_CODE,
  SERVICE_HOST_PROFILE_OWNED_EXIT_CODE,
  SESSION_HOST_SERVICE_SWITCH,
} from '../host-main-file'
import { startSessionHostCliIfRequested } from '../session-host-cli-entry'

describe('Session Host desktop UI', () => {
  // The Host inherits OPENWAGGLE_AUTOMATION, so it must block native UI like the GUI does, for
  // example an MCP sign-in page that would otherwise open the user's browser during automation.
  it('installs the automation desktop UI blockers before anything else starts', async () => {
    vi.clearAllMocks()
    expect(startSessionHostCliIfRequested(['session-host-internal'])).toBe(true)
    await vi.waitFor(() => expect(mocks.exit).toHaveBeenCalledWith(0))

    const [installed] = mocks.installDesktopUiBlockers.mock.invocationCallOrder
    const [settings] = mocks.initializeSettings.mock.invocationCallOrder
    expect(installed).toBeLessThan(settings ?? 0)
  })
})

describe('Session Host error reporting', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.order.length = 0
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
  })

  it('starts reporting once Settings load and flushes reports before a clean exit', async () => {
    expect(startSessionHostCliIfRequested(['session-host-internal'])).toBe(true)
    await vi.waitFor(() => expect(mocks.exit).toHaveBeenCalledWith(0))

    expect(mocks.startErrorReporting).toHaveBeenCalledWith('session-host')
    expect(mocks.reportStartupFailure).not.toHaveBeenCalled()
    expect(mocks.order).toEqual(['initialize-settings', 'start-reporting', 'flush-reports', 'exit'])
  })

  it('reports an unrecoverable error and flushes it before exiting', async () => {
    const failure = new Error('migration failed')
    mocks.initializeRuntime.mockRejectedValueOnce(failure)

    expect(startSessionHostCliIfRequested(['session-host-internal'])).toBe(true)
    await vi.waitFor(() => expect(mocks.exit).toHaveBeenCalledWith(1))

    expect(mocks.startErrorReporting).not.toHaveBeenCalled()
    expect(mocks.reportStartupFailure).toHaveBeenCalledWith(failure, 'session-host')
    expect(mocks.order).toEqual(['report-error', 'flush-reports', 'exit'])
  })
})

describe('Session Host launched while another Host owns the profile', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.order.length = 0
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
  })

  // Clients in separate processes (the app, a CLI, an MCP session tool) can each launch a Host
  // when they find it stopped. Only one can own the profile; the others leave it to that one.
  it('exits cleanly without starting, logging a crash, or reporting one', async () => {
    mocks.acquireOwnership.mockRejectedValueOnce(
      Object.assign(new Error('Session Host ownership is already held.'), { code: 'ELOCKED' }),
    )

    expect(startSessionHostCliIfRequested(['session-host-internal'])).toBe(true)
    await vi.waitFor(() => expect(mocks.exit).toHaveBeenCalled())

    expect(mocks.exit).toHaveBeenCalledWith(0)
    expect(mocks.initializeRuntime).not.toHaveBeenCalled()
    expect(mocks.startHost).not.toHaveBeenCalled()
    expect(mocks.reportStartupFailure).not.toHaveBeenCalled()
    expect(mocks.logger.error).not.toHaveBeenCalled()
    expect(mocks.logger.info).toHaveBeenCalledWith(expect.stringContaining('Another Session Host'))
  })

  // `openwaggle host run` (ADR 0095): systemd restarts only a unit that failed, so exiting with 0
  // after a Host a command started on demand would leave the service stopped for good.
  it('exits with a failure for the service manager to retry when it is the service Host', async () => {
    mocks.acquireOwnership.mockRejectedValueOnce(
      Object.assign(new Error('Session Host ownership is already held.'), { code: 'ELOCKED' }),
    )
    mocks.switches.add(SESSION_HOST_SERVICE_SWITCH)
    try {
      expect(startSessionHostCliIfRequested(['session-host-internal'])).toBe(true)
      await vi.waitFor(() => expect(mocks.exit).toHaveBeenCalled())
    } finally {
      mocks.switches.clear()
    }

    expect(mocks.exit).toHaveBeenCalledWith(SERVICE_HOST_PROFILE_OWNED_EXIT_CODE)
    expect(SERVICE_HOST_PROFILE_OWNED_EXIT_CODE).not.toBe(0)
    expect(mocks.startHost).not.toHaveBeenCalled()
  })

  it.each(['upgrade', 'recovery'] as const)(
    'exits with a restart status when a service Host finishes a %s drain',
    async (reason) => {
      mocks.drainReason.mockReturnValueOnce(reason)
      mocks.switches.add(SESSION_HOST_SERVICE_SWITCH)
      try {
        expect(startSessionHostCliIfRequested(['session-host-internal'])).toBe(true)
        await vi.waitFor(() => expect(mocks.exit).toHaveBeenCalled())
      } finally {
        mocks.switches.clear()
      }

      expect(mocks.exit).toHaveBeenCalledWith(SERVICE_HOST_DRAIN_RESTART_EXIT_CODE)
      expect(SERVICE_HOST_DRAIN_RESTART_EXIT_CODE).not.toBe(0)
    },
  )

  it('exits with 0 when a service Host finishes an explicit stop drain', async () => {
    mocks.drainReason.mockReturnValueOnce('stop')
    mocks.switches.add(SESSION_HOST_SERVICE_SWITCH)
    try {
      expect(startSessionHostCliIfRequested(['session-host-internal'])).toBe(true)
      await vi.waitFor(() => expect(mocks.exit).toHaveBeenCalled())
    } finally {
      mocks.switches.clear()
    }

    expect(mocks.exit).toHaveBeenCalledWith(0)
  })
})
