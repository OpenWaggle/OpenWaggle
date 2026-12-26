import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProcessRow } from '../../bench/app-processes'
import { AppProcessTracker } from '../../bench/app-process-tracker'
import {
  createInspectorTransport,
  type InspectorSocketLike,
  selectNodeExecutionContext,
} from '../../perf/lib/main-inspector'
import { hasNodeProcess, mainModuleLoaded } from '../../perf/lib/main-process-ipc'
import {
  followProfileSessionHosts,
  hostRunning,
  readProfileSessionHostPids,
  removeProfileDirectory,
  sampleProfileDirectory,
} from '../ab-sample'

const CHECKOUT = '/work/checkout'
const ELECTRON = `${CHECKOUT}/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron`
const temporaryDirectories: string[] = []

afterEach(() => {
  while (temporaryDirectories.length > 0) {
    const directory = temporaryDirectories.pop()
    if (directory) fs.rmSync(directory, { recursive: true, force: true })
  }
})

function makeTemporaryDirectory() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'openwaggle-ab-sample-'))
  temporaryDirectories.push(directory)
  return directory
}

function row(pid: number, ppid: number, command: string) {
  return { pid, ppid, rssBytes: 1, command } satisfies ProcessRow
}

function errnoError(code: string) {
  return Object.assign(new Error(`${code}: busy`), { code })
}

const window = row(10, 1, `${ELECTRON} ${CHECKOUT}`)
const renderer = row(11, 10, `${ELECTRON} --type=renderer`)

/** A tracker that follows the launched window over a fixed process table. */
function launched(rows: readonly ProcessRow[]) {
  const tracker = new AppProcessTracker(() => rows)
  tracker.follow(window.pid)
  return tracker
}

describe('whether an A/B sample finds its Session Host running', () => {
  it.each([
    ['an Electron Host', `${ELECTRON} --expose-gc ${CHECKOUT} session-host-internal`],
    ['a Node Host on its boot entry', `${ELECTRON} --expose-gc ${CHECKOUT}/out/main/host-boot.js`],
    ['a Node Host on its bundle', `${ELECTRON} --expose-gc ${CHECKOUT}/out/main/host-main.js`],
  ])('finds %s the launch started', (_shape, command) => {
    expect(hostRunning(launched([window, renderer, row(12, 10, command)]))).toBe(true)
  })

  it('finds none among launched processes that are not a Host', () => {
    expect(hostRunning(launched([window, renderer, row(12, 10, '/bin/zsh -il')]))).toBe(false)
  })

  it('finds an orphaned Windows Session Host from the scratch profile Host log', () => {
    const userData = makeTemporaryDirectory()
    const logs = path.join(userData, 'logs')
    fs.mkdirSync(logs, { recursive: true })
    fs.writeFileSync(
      path.join(logs, 'openwaggle-host-2026-12-26.log'),
      [
        '11:57:25.100Z [session-host/drain] Session Host listening {"hostInstanceId":"a","processId":4242}',
        '11:57:26.100Z [session-host/drain] Session Host listening {"hostInstanceId":"b","processId":4243}',
        '11:57:27.100Z [session-host/drain] Session Host listening {"hostInstanceId":"c","processId":4244}',
      ].join('\n'),
    )
    fs.writeFileSync(
      path.join(logs, 'openwaggle-2026-12-26.log'),
      '11:57:25.100Z [session-host/drain] Session Host listening {"hostInstanceId":"d","processId":9999}\n',
    )

    expect(readProfileSessionHostPids(userData)).toEqual([4242, 4243, 4244])

    const installRoot = `${CHECKOUT}/node_modules/electron/dist/Electron.app`
    // On Windows, the PowerShell helper (pid 888) has already exited, so ppid is not the window.
    const windowsHost = row(4242, 888, `${ELECTRON} --expose-gc ${CHECKOUT}/out/main/host-boot.js`)
    const recycled = row(4243, 1, 'C:\\Windows\\System32\\notepad.exe')
    const otherInstallHost = row(
      4244,
      1,
      '/Applications/OpenWaggle.app/Contents/MacOS/OpenWaggle --expose-gc /Applications/OpenWaggle.app/Contents/Resources/app.asar/out/main/host-boot.js',
    )
    let rows: readonly ProcessRow[] = [window, renderer, recycled, otherInstallHost]
    const tracker = new AppProcessTracker(() => rows)
    tracker.follow(window.pid)
    const seenHostPids = new Set<number>()
    expect(hostRunning(tracker)).toBe(false)

    // If a snapshot misses Host 4242 before it is observed, a later call still retries it.
    followProfileSessionHosts(tracker, userData, installRoot, seenHostPids)
    expect(hostRunning(tracker)).toBe(false)
    expect(seenHostPids.has(4242)).toBe(false)

    rows = [window, renderer, windowsHost, recycled, otherInstallHost]
    followProfileSessionHosts(tracker, userData, installRoot, seenHostPids)
    expect(hostRunning(tracker)).toBe(true)
    expect(tracker.observe().map((entry) => entry.pid)).toEqual([10, 11, 4242])
    expect(seenHostPids.has(4242)).toBe(true)

    // After Host 4242 exits, a later launch reusing pid 4242 for another Host must not be followed.
    rows = [window, renderer]
    expect(hostRunning(tracker)).toBe(false)
    rows = [window, renderer, windowsHost]
    followProfileSessionHosts(tracker, userData, installRoot, seenHostPids)
    expect(hostRunning(tracker)).toBe(false)
  })
})

describe('scratch profile directory naming and cleanup', () => {
  it('gives retries a fresh profile directory name', () => {
    expect(sampleProfileDirectory('/tmp/ab', { order: 0, build: 'base' })).toBe('/tmp/ab/0-base')
    expect(sampleProfileDirectory('/tmp/ab', { order: 0, build: 'base', attempt: 1 })).toBe(
      '/tmp/ab/0-base',
    )
    expect(sampleProfileDirectory('/tmp/ab', { order: 0, build: 'base', attempt: 2 })).toBe(
      '/tmp/ab/0-base-attempt-2',
    )
  })

  it('retries transient Windows lock errors and invokes onLocked before each retry', async () => {
    let calls = 0
    const onLocked = vi.fn()
    const waits: number[] = []

    await removeProfileDirectory('/tmp/ab/0-base', {
      remove: () => {
        calls += 1
        if (calls === 1) throw errnoError('EBUSY')
        if (calls === 2) throw errnoError('EPERM')
      },
      onLocked,
      wait: async (ms) => {
        waits.push(ms)
      },
      maxAttempts: 4,
      retryBaseMs: 50,
    })

    expect(calls).toBe(3)
    expect(onLocked).toHaveBeenCalledTimes(2)
    expect(waits).toEqual([50, 100])
  })

  it('does not retry non-lock removal errors', async () => {
    const onLocked = vi.fn()
    await expect(
      removeProfileDirectory('/tmp/ab/0-base', {
        remove: () => {
          throw errnoError('EINVAL')
        },
        onLocked,
        wait: async () => undefined,
      }),
    ).rejects.toThrow('EINVAL')
    expect(onLocked).not.toHaveBeenCalled()
  })
})

describe('inspector Node.js context selection', () => {
  it('skips non-Node contexts and picks the context exposing process', async () => {
    let time = 0
    let ids = [1]
    let contextTwoReady = false

    const selected = await selectNodeExecutionContext({
      contextIds: () => ids,
      hasProcess: async (id) => {
        if (id === 1) throw new Error('ReferenceError: process is not defined')
        return id === 2 && contextTwoReady
      },
      deadline: 500,
      now: () => time,
      wait: async (ms) => {
        time += ms
        ids = [1, 2]
        contextTwoReady = time >= 100
      },
    })

    expect(selected).toBe(2)
  })

  it('returns false from mainModuleLoaded instead of throwing when process is absent', () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'process')
    try {
      Object.defineProperty(globalThis, 'process', { value: undefined, configurable: true })
      expect(hasNodeProcess()).toBe(false)
      expect(mainModuleLoaded()).toBe(false)
    } finally {
      if (descriptor) Object.defineProperty(globalThis, 'process', descriptor)
    }
  })

  it('rejects pending inspector requests when the socket closes or times out', async () => {
    const listeners = new Map<string, ((event: { readonly data?: unknown }) => void)[]>()
    let state: number = WebSocket.OPEN
    const socket: InspectorSocketLike = {
      get readyState() {
        return state
      },
      send: () => undefined,
      close: () => {
        state = WebSocket.CLOSED
      },
      addEventListener: (type, listener) => {
        listeners.set(type, [...(listeners.get(type) ?? []), listener])
      },
    }
    const transport = createInspectorTransport(socket)

    const timedOut = transport.send('Runtime.enable', {}, Date.now() + 10)
    await expect(timedOut).rejects.toThrow('Inspector request Runtime.enable timed out.')

    const pending = transport.send('Runtime.enable')
    state = WebSocket.CLOSED
    for (const listener of listeners.get('close') ?? []) listener({})
    await expect(pending).rejects.toThrow('Inspector connection closed.')
    await expect(transport.send('Runtime.disable')).rejects.toThrow('Inspector connection closed.')
  })
})
