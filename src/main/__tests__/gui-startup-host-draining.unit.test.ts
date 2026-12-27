/**
 * A window that starts while its Session Host drains for a Run (round 5 QA, P1b): the Host refuses
 * the window's startup Settings writes as stopping. The window still attaches, so it serves the
 * Run's desktop tools, and makes each write once a Host takes it. The machine connection is the
 * real one up to its socket, so its first attach is not a reconnect, as in the app.
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GuiMachineConnectionHooks } from '../session-host/gui-machine-connection'
import { LocalSessionClientProtocolError } from '../session-host/local-session-client-protocol-error'

/** How the Host answers a Settings write: taken, refused as stopping, mid hand-over, or failed. */
type HostAnswer = 'ok' | 'stopping' | 'handing-over' | 'failed'

interface HarnessState {
  userData: string
  answer: (patch: unknown) => HostAnswer
  readonly updates: unknown[]
  readonly connections: GuiMachineConnectionHooks[]
}

const state = vi.hoisted(() => {
  const initial: HarnessState = {
    userData: '',
    answer: () => 'stopping',
    updates: [],
    connections: [],
  }
  return initial
})
const releaseGuiBackendGate = vi.hoisted(() => vi.fn())
const startAppGuiDesktopServices = vi.hoisted(() => vi.fn(async () => async () => undefined))

vi.mock('electron', () => ({
  app: { getPath: () => state.userData, getVersion: () => '1.0.0' },
}))
vi.mock('../desktop-ui', () => ({ isAutomationMode: () => true }))
vi.mock('../logger', () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}))
vi.mock('../session-host/gui-session-host-restart-entry', () => ({
  checkStaleSessionHost: vi.fn(),
}))
vi.mock('../env', () => ({ env: { OPENWAGGLE_AUTOMATION_PROJECT_PATH: '/repo/qa-project' } }))
vi.mock('../error-reporting', () => ({ startErrorReporting: vi.fn(async () => undefined) }))
vi.mock('../gui-auto-updater', () => ({ startGuiAutoUpdater: vi.fn(async () => undefined) }))
vi.mock('../gui-backend-gate', () => ({ releaseGuiBackendGate }))
vi.mock('../application/gui-session-command-router', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('../application/gui-session-command-router')>()
  return {
    GuiSessionHostRetiredForUpgradeError: original.GuiSessionHostRetiredForUpgradeError,
    invokeConfiguredHostUi: vi.fn(async (channel: string, args: readonly unknown[]) => {
      if (channel === 'settings:get') return { handled: true, result: {} }
      const answer = state.answer(args[0])
      if (answer === 'stopping') {
        throw new LocalSessionClientProtocolError(
          'host_draining',
          'The Session Host is stopping and is no longer accepting new work; try again once it has stopped.',
          { retryable: true },
        )
      }
      if (answer === 'handing-over') throw new original.GuiSessionHostRetiredForUpgradeError()
      if (answer === 'failed') {
        throw new LocalSessionClientProtocolError('protocol_error', 'The settings were invalid.', {
          retryable: false,
        })
      }
      state.updates.push(args[0])
      return { handled: true, result: { ok: true } }
    }),
  }
})
// The machine connection up to its socket: the client module and its reconnect rule are real.
vi.mock('../session-host/gui-machine-connection', () => ({
  GuiMachineConnection: class {
    readonly close = vi.fn()
    constructor(_client: unknown, hooks: GuiMachineConnectionHooks) {
      state.connections.push(hooks)
    }
  },
}))
vi.mock('../session-host/gui-session-host-lifecycle', () => ({
  prepareGuiSessionHostLifecycle: async () => ({
    client: { paths: {}, clientVersion: '1.0.0' },
    start: async () => undefined,
    stop: async () => undefined,
  }),
}))
vi.mock('../gui-desktop-services', () => ({ startAppGuiDesktopServices }))
vi.mock('../usage-statistics/usage-statistics-gui', () => ({ startGuiUsageStatistics: vi.fn() }))
vi.mock('../store/settings', () => ({ hydrateSettingsStoreFromHost: vi.fn() }))
// Startup schedules the voice model download, and the faked timers fire it: it would download
// into this test's userData while teardown removes it, leaving `models/transformers` behind.
vi.mock('../voice/voice-model', () => ({ scheduleVoiceModelDownload: vi.fn() }))

const { clearGuiBackend, startGuiBackend } = await import('../gui-backend-startup')
const { configureGuiMachineConnection } = await import('../session-host/gui-machine-client')
const { dropPendingStartupHostWrites } = await import('../gui-startup-host-writes')

const CHANNEL_PATCH = { updateChannel: 'beta' }
const PROJECT_PATCH = { projectPath: '/repo/qa-project', recentProjects: ['/repo/qa-project'] }
const intentFile = () => path.join(state.userData, 'install-update-channel')
const always = (answer: HostAnswer) => () => answer

const start = () =>
  startGuiBackend({
    progress: fromPartial({}),
    signal: new AbortController().signal,
    onHostUnderway: () => undefined,
    hostHeadStart: Promise.resolve(),
    startupMark: () => undefined,
    loadRuntime: async () =>
      fromPartial({
        initializeGuiRuntime: async () => undefined,
        runGuiEffect: vi.fn(),
        disposeGuiRuntime: vi.fn(),
      }),
  })

/** The window's machine connection to a Host comes up: the first time, or again after a loss. */
function machineConnectionUp() {
  if (state.connections.length === 0) {
    configureGuiMachineConnection({ paths: fromPartial({}), clientVersion: '1.0.0' })
  }
  state.connections.at(-1)?.onConnected()
}

/** Lets pending writes and their file reads settle on real I/O. */
const settle = () => new Promise((resolve) => setImmediate(resolve))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  state.userData = mkdtempSync(path.join(tmpdir(), 'ow-startup-draining-'))
  state.answer = always('stopping')
  state.updates.length = 0
  state.connections.length = 0
  configureGuiMachineConnection(null)
  releaseGuiBackendGate.mockClear()
  startAppGuiDesktopServices.mockClear()
  clearGuiBackend()
  // The installer chose a channel for this install.
  writeFileSync(intentFile(), 'beta\n')
})

afterEach(() => {
  dropPendingStartupHostWrites()
  vi.useRealTimers()
  rmSync(state.userData, { recursive: true, force: true })
})

describe('a window that starts while its Session Host is stopping', () => {
  it('attaches and serves desktop tools although the Host refuses its Settings writes', async () => {
    await expect(start()).resolves.toBeUndefined()

    expect(startAppGuiDesktopServices).toHaveBeenCalledOnce()
    expect(releaseGuiBackendGate).toHaveBeenCalledOnce()
    expect(state.updates).toEqual([])
    // The installer's channel waits on disk, so a quit before a Host takes it keeps it.
    expect(existsSync(intentFile())).toBe(true)
  })

  it('makes the writes when the first Host its machine connection reaches is the new one', async () => {
    await start()
    // The stopping Host exited before the window's first machine request: no reconnect follows.
    state.answer = always('ok')
    machineConnectionUp()

    await vi.advanceTimersByTimeAsync(1_000)
    await vi.waitFor(() => expect(state.updates).toHaveLength(2))

    expect(state.updates).toEqual(expect.arrayContaining([CHANNEL_PATCH, PROJECT_PATCH]))
    await vi.waitFor(() => expect(existsSync(intentFile())).toBe(false))
    await vi.advanceTimersByTimeAsync(120_000)
    machineConnectionUp()
    await settle()
    expect(state.updates).toHaveLength(2)
  })

  it('makes them at once when the machine connection is back', async () => {
    machineConnectionUp()
    await start()
    state.answer = always('ok')

    machineConnectionUp()

    await vi.waitFor(() => expect(state.updates).toHaveLength(2))
  })

  it('keeps them pending while the Host hands over or the next one stops too', async () => {
    await start()
    state.answer = always('handing-over')
    await vi.advanceTimersByTimeAsync(1_000)
    await settle()
    state.answer = always('stopping')
    await vi.advanceTimersByTimeAsync(2_000)
    await settle()
    expect(state.updates).toEqual([])

    state.answer = always('ok')
    await vi.advanceTimersByTimeAsync(5_000)

    await vi.waitFor(() => expect(state.updates).toHaveLength(2))
  })

  it('still fails the start when a write fails for another reason', async () => {
    state.answer = always('failed')

    await expect(start()).rejects.toThrow('The settings were invalid.')
    expect(startAppGuiDesktopServices).not.toHaveBeenCalled()
  })

  it('leaves nothing pending when the start fails after a write was deferred, so Retry makes it once', async () => {
    // The channel is refused as stopping, then the project write fails the start.
    state.answer = (patch) =>
      typeof patch === 'object' && patch !== null && 'projectPath' in patch ? 'failed' : 'stopping'
    await expect(start()).rejects.toThrow('The settings were invalid.')
    state.answer = always('ok')
    machineConnectionUp()
    machineConnectionUp()
    await vi.advanceTimersByTimeAsync(120_000)
    await settle()
    expect(state.updates).toEqual([])

    await start()

    expect(state.updates).toEqual([CHANNEL_PATCH, PROJECT_PATCH])
  })
})
