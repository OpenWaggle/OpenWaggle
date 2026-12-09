/**
 * A window that starts while its Session Host drains for a Run (round 5 QA, P1b): the Host refuses
 * the window's startup Settings writes as stopping. The window still attaches, so it serves the
 * Run's desktop tools, and makes each write once it reaches a Host again.
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocalSessionClientProtocolError } from '../session-host/local-session-client-protocol-error'

const state = vi.hoisted(() => ({
  userData: '',
  refusal: 'host_draining',
  hostStopping: true,
  updates: new Array<unknown>(),
  hostBack: new Set<() => void>(),
}))
const releaseGuiBackendGate = vi.hoisted(() => vi.fn())
const startAppGuiDesktopServices = vi.hoisted(() => vi.fn(async () => async () => undefined))

vi.mock('electron', () => ({
  app: { getPath: () => state.userData, getVersion: () => '1.0.0' },
}))
vi.mock('../desktop-ui', () => ({ isAutomationMode: () => true }))
vi.mock('../logger', () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}))
vi.mock('../env', () => ({ env: { OPENWAGGLE_AUTOMATION_PROJECT_PATH: '/repo/qa-project' } }))
vi.mock('../error-reporting', () => ({ startErrorReporting: vi.fn(async () => undefined) }))
vi.mock('../gui-auto-updater', () => ({ startGuiAutoUpdater: vi.fn(async () => undefined) }))
vi.mock('../gui-backend-gate', () => ({ releaseGuiBackendGate }))
vi.mock('../application/gui-session-command-router', () => ({
  invokeConfiguredHostUi: vi.fn(async (channel: string, args: readonly unknown[]) => {
    if (channel === 'settings:get') return { handled: true, result: {} }
    if (state.hostStopping) {
      throw new LocalSessionClientProtocolError(
        state.refusal,
        'The Session Host is stopping and is no longer accepting new work; try again once it has stopped.',
        { retryable: true },
      )
    }
    state.updates.push(args[0])
    return { handled: true, result: { ok: true } }
  }),
}))
vi.mock('../session-host/gui-machine-client', () => ({
  onGuiMachineReconnected: (listener: () => void) => {
    state.hostBack.add(listener)
    return () => state.hostBack.delete(listener)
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

const { clearGuiBackend, startGuiBackend } = await import('../gui-backend-startup')

const PROJECT_PATCH = { projectPath: '/repo/qa-project', recentProjects: ['/repo/qa-project'] }
const intentFile = () => path.join(state.userData, 'install-update-channel')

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

/** The window reached a Host again: the stopping one exited and a new one answers. */
async function hostComesBack(stopping = false) {
  state.hostStopping = stopping
  for (const listener of [...state.hostBack]) listener()
  await vi.waitFor(() => {
    if (!stopping) expect(state.updates).toHaveLength(2)
  })
}

beforeEach(() => {
  state.userData = mkdtempSync(path.join(tmpdir(), 'ow-startup-draining-'))
  state.refusal = 'host_draining'
  state.hostStopping = true
  state.updates.length = 0
  state.hostBack.clear()
  releaseGuiBackendGate.mockClear()
  startAppGuiDesktopServices.mockClear()
  clearGuiBackend()
  // The installer chose a channel for this install.
  writeFileSync(intentFile(), 'beta\n')
})

afterEach(() => {
  rmSync(state.userData, { recursive: true, force: true })
})

describe('a window that starts while its Session Host is stopping', () => {
  it('attaches and serves desktop tools although the Host refuses its Settings writes', async () => {
    await expect(start()).resolves.toBeUndefined()

    expect(startAppGuiDesktopServices).toHaveBeenCalledOnce()
    expect(releaseGuiBackendGate).toHaveBeenCalledOnce()
    expect(state.updates).toEqual([])
    // The installer's channel waits on disk, so a quit before the Host is back keeps it.
    expect(existsSync(intentFile())).toBe(true)
  })

  it('makes each refused write once it reaches a Host again', async () => {
    await start()

    await hostComesBack()

    expect(state.updates).toEqual(
      expect.arrayContaining([{ updateChannel: 'beta' }, PROJECT_PATCH]),
    )
    expect(existsSync(intentFile())).toBe(false)
    // Later reconnects write nothing more.
    for (const listener of [...state.hostBack]) listener()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(state.updates).toHaveLength(2)
  })

  it('still fails the start when a write fails for another reason', async () => {
    state.refusal = 'protocol_error'

    await expect(start()).rejects.toThrow('The Session Host is stopping')
    expect(startAppGuiDesktopServices).not.toHaveBeenCalled()
  })

  it('waits again when the next Host it reaches is stopping too', async () => {
    await start()

    await hostComesBack(true)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(state.updates).toEqual([])
    await hostComesBack()

    expect(state.updates).toHaveLength(2)
  })
})
