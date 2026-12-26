import { describe, expect, it, vi } from 'vitest'
import {
  appMemory,
  electronDistribution,
  type ProcessRow,
  parsePosixProcesses,
  parseWindowsProcesses,
  processRole,
  selectAppProcesses,
} from '../app-processes'
import { AppProcessTracker } from '../app-process-tracker'

const APP = '/tmp/install/OpenWaggle.app'
const EXE = `${APP}/Contents/MacOS/OpenWaggle`
const HELPER = `${APP}/Contents/Frameworks/OpenWaggle Helper (Renderer).app/Contents/MacOS/x`

describe('process table parsing', () => {
  it('reads ps rows with command lines that contain spaces', () => {
    expect(
      parsePosixProcesses(
        `  10     1  2048 ${EXE} --flag\n  11    10   512 ${HELPER} --type=renderer\nbad\n`,
      ),
    ).toEqual([
      { pid: 10, ppid: 1, rssBytes: 2048 * 1024, command: `${EXE} --flag` },
      { pid: 11, ppid: 10, rssBytes: 512 * 1024, command: `${HELPER} --type=renderer` },
    ])
  })

  it('reads one Windows process as an object and several as an array', () => {
    const row = {
      ProcessId: 4,
      ParentProcessId: 1,
      WorkingSetSize: 4096,
      ExecutablePath: 'C:\\App\\OpenWaggle.exe',
      CommandLine: null,
    }
    expect(parseWindowsProcesses(JSON.stringify(row))).toEqual([
      { pid: 4, ppid: 1, rssBytes: 4096, command: 'C:\\App\\OpenWaggle.exe' },
    ])
    expect(parseWindowsProcesses(JSON.stringify([row, { ...row, ProcessId: 5 }]))).toHaveLength(2)
  })
})

describe('the app processes', () => {
  const rows = [
    { pid: 10, ppid: 1, rssBytes: 100, command: EXE },
    { pid: 11, ppid: 10, rssBytes: 10, command: `${HELPER} --type=renderer` },
    // A Host a CLI run started, reparented to launchd once the CLI exited.
    { pid: 20, ppid: 1, rssBytes: 50, command: `${EXE} session-host-internal` },
    { pid: 21, ppid: 20, rssBytes: 5, command: '/bin/zsh -il' },
    { pid: 30, ppid: 1, rssBytes: 999, command: '/usr/bin/unrelated' },
    { pid: 40, ppid: 1, rssBytes: 7, command: `C:\\Users\\Runner\\OpenWaggle\\OpenWaggle.exe` },
  ]

  it('takes the launched tree and every process run from the install, with descendants', () => {
    const selected = selectAppProcesses(rows, {
      rootPids: [10],
      installPaths: [APP, 'c:/users/runner/openwaggle'],
      excludePids: [11],
    })
    expect(selected.map((row) => row.pid).sort((a, b) => a - b)).toEqual([10, 20, 21, 40])
  })

  it('sums resident memory by role', () => {
    const memory = appMemory(rows.slice(0, 4), [APP])
    expect(memory).toMatchObject({
      rssBytes: 165,
      processCount: 4,
      byRole: {
        main: { count: 1, rssBytes: 100 },
        renderer: { count: 1, rssBytes: 10 },
        'session-host': { count: 1, rssBytes: 50 },
        child: { count: 1, rssBytes: 5 },
      },
    })
  })

  it.each([
    [`${HELPER} --type=gpu-process`, 'gpu'],
    [`${HELPER} --type=utility --utility-sub-type=network.mojom.NetworkService`, 'network'],
    [`${HELPER} --type=utility --utility-sub-type=storage.mojom.StorageService`, 'utility'],
    [`${HELPER} --type=crashpad-handler`, 'crashpad'],
    [`${EXE} --expose-gc session-host-internal`, 'session-host'],
    [`${EXE} --expose-gc ${APP}/Contents/Resources/app.asar/out/main/host-boot.js`, 'session-host'],
    [`${EXE} --expose-gc ${APP}/Contents/Resources/app.asar/out/main/host-main.js`, 'session-host'],
    [`${EXE} {"transformersPath":"x"}`, 'embedding'],
    ['/home/runner/openwaggle.AppImage', 'launcher'],
    [`${EXE} run --project x`, 'cli'],
    ['/usr/lib/webkit2gtk-4.1/WebKitWebProcess 12', 'webview'],
  ] as const)('names %s a %s process', (command, role) => {
    expect(processRole(command, [APP])).toBe(role)
  })
})

describe('an app followed by ancestry', () => {
  const CHECKOUT = '/work/checkout'
  const ELECTRON = `${CHECKOUT}/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron`
  const HOST = `${ELECTRON} ${CHECKOUT} session-host-internal`
  const window = { pid: 10, ppid: 5, rssBytes: 100, command: `${ELECTRON} ${CHECKOUT}` }
  const renderer = { pid: 11, ppid: 10, rssBytes: 10, command: `${ELECTRON} --type=renderer` }
  const host = { pid: 12, ppid: 10, rssBytes: 50, command: HOST }
  const hostShell = { pid: 13, ppid: 12, rssBytes: 5, command: '/bin/zsh -il' }
  // Not the app's: a shell working in the checkout, and the checkout's development app, which
  // runs the same Electron with the same arguments.
  const others = [
    { pid: 30, ppid: 1, rssBytes: 1, command: `/bin/zsh -c cd ${CHECKOUT} && bun run check` },
    { pid: 31, ppid: 30, rssBytes: 1, command: `${ELECTRON} ${CHECKOUT}` },
    { pid: 32, ppid: 31, rssBytes: 1, command: HOST },
  ]

  function following(rows: readonly ProcessRow[]) {
    const table = { rows }
    const tracker = new AppProcessTracker(() => table.rows)
    const pids = () =>
      tracker
        .observe()
        .map((row) => row.pid)
        .sort((a, b) => a - b)
    return { table, tracker, pids }
  }

  it('takes the launched process and what it started, not what names its directory', () => {
    const { tracker, pids } = following([window, renderer, host, hostShell, ...others])
    tracker.follow(10)

    expect(pids()).toEqual([10, 11, 12, 13])
  })

  it('keeps the Host and its children once the window that started it has quit', () => {
    const { table, tracker, pids } = following([window, renderer, host, hostShell, ...others])
    tracker.follow(10)
    tracker.observe()

    // The window and its renderer are gone; the Host is launchd's child now.
    table.rows = [{ ...host, ppid: 1 }, hostShell, ...others]

    expect(pids()).toEqual([12, 13])
  })

  it('does not find a Host it never saw under the window', () => {
    const { tracker, pids } = following([{ ...host, ppid: 1 }, hostShell, ...others])
    tracker.follow(10)

    expect(pids()).toEqual([])
  })

  it('forgets a process whose id another process was given', () => {
    const { table, tracker, pids } = following([window, host])
    tracker.follow(10)
    tracker.observe()

    table.rows = [{ pid: 12, ppid: 1, rssBytes: 1, command: '/usr/bin/unrelated' }]

    expect(pids()).toEqual([])
  })

  it('gives a cleanup the processes last seen when the process table cannot be read', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const table: { rows: readonly ProcessRow[] | null } = { rows: [window, host, ...others] }
    const tracker = new AppProcessTracker(() => {
      if (table.rows === null) throw new Error('ps: spawn failed')
      return table.rows
    })
    tracker.follow(10)
    tracker.observe()
    table.rows = null

    expect(() => tracker.observe()).toThrow('ps: spawn failed')
    expect(tracker.observeOrLast().map((row) => row.pid)).toEqual([10, 12])
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('ps: spawn failed'))
    logged.mockRestore()
  })

  it('follows a second launch beside what is left of the first', () => {
    const { table, tracker, pids } = following([window, host])
    tracker.follow(10)
    tracker.observe()

    table.rows = [
      { ...host, ppid: 1 },
      { ...window, pid: 40 },
      { ...renderer, pid: 41, ppid: 40 },
    ]
    tracker.follow(40)
    tracker.follow(undefined)

    expect(pids()).toEqual([12, 40, 41])
  })

  it('follows a matching orphaned process by pid and ignores recycled or missing pids', () => {
    const windowsHost = { ...host, pid: 50, ppid: 999 }
    const windowsHostChild = { pid: 51, ppid: 50, rssBytes: 5, command: 'cmd.exe' }
    const recycled = { pid: 60, ppid: 1, rssBytes: 1, command: '/usr/bin/unrelated' }
    const { tracker, pids } = following([
      window,
      windowsHost,
      windowsHostChild,
      recycled,
      ...others,
    ])
    tracker.follow(10)
    tracker.followIfMatching(50, (row) => row.command.includes('session-host-internal'))
    tracker.followIfMatching(60, (row) => row.command.includes('session-host-internal'))
    tracker.followIfMatching(70, (row) => row.command.includes('session-host-internal'))

    expect(pids()).toEqual([10, 50, 51])
  })
})

describe('where an unpackaged app runs from', () => {
  const ELECTRON = '/work/checkout/node_modules/electron/dist'

  it('is the Electron bundle on macOS, which holds the helper apps too', () => {
    expect(electronDistribution(`${ELECTRON}/Electron.app/Contents/MacOS/Electron`, 'darwin')).toBe(
      `${ELECTRON}/Electron.app`,
    )
  })

  it('is the directory of the binary on Linux and Windows', () => {
    expect(electronDistribution(`${ELECTRON}/electron`, 'linux')).toBe(ELECTRON)
    expect(electronDistribution(`${ELECTRON}/electron.exe`, 'win32')).toBe(ELECTRON)
  })
})
