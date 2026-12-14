/**
 * The resident memory of a running OpenWaggle app, by process, on macOS, Linux and Windows. It reads
 * the OS process table the way the Electrobun proof does (`ps -A -o pid=,ppid=,rss=`, Windows
 * `Win32_Process.WorkingSetSize`), and adds each process's command line so the total can be split
 * by role. Shell-neutral: it names Electron's Chromium helpers, CEF's and the Bun-run Electrobun
 * processes alike, so both shells' numbers come from the same counting.
 *
 * The app's processes are the launched process and its descendants, plus every process whose
 * command line names the install directory and its descendants: a Session Host that outlived the
 * process that started it (a CLI run) is reparented and is no longer the window's descendant.
 *
 * That holds for an install only the measurement uses. A built checkout runs on the checkout's own
 * Electron, which a development app or a test may be running too, and its directory is in the
 * command line of every shell that works there: `AppProcessTracker` follows such an app by
 * ancestry instead.
 */
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { isSessionHostCommandLine } from '../../src/main/host-main-file'

export interface ProcessRow {
  readonly pid: number
  readonly ppid: number
  readonly rssBytes: number
  readonly command: string
}

export type ProcessRole =
  | 'main'
  | 'session-host'
  | 'embedding'
  | 'renderer'
  | 'gpu'
  | 'network'
  | 'utility'
  | 'crashpad'
  | 'zygote'
  | 'webview'
  | 'launcher'
  | 'cli'
  | 'child'

export interface RoleTotal {
  readonly count: number
  readonly rssBytes: number
}

export interface AppProcessMemory {
  readonly pid: number
  readonly ppid: number
  readonly role: ProcessRole
  /** Chromium's `--type` and `--utility-sub-type`, which tell its helpers apart. */
  readonly kind: string
  readonly rssBytes: number
}

export interface AppMemory {
  readonly rssBytes: number
  readonly processCount: number
  readonly byRole: Readonly<Partial<Record<ProcessRole, RoleTotal>>>
  readonly processes: readonly AppProcessMemory[]
}

const KIB = 1024
const EXEC_BUFFER_BYTES = 64 * KIB * KIB
const WINDOWS_PROCESSES =
  'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,WorkingSetSize,ExecutablePath,CommandLine | ConvertTo-Json -Compress'
const POSIX_ROW = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/u

function numberField(row: object, key: string) {
  const value: unknown = Reflect.get(row, key)
  return typeof value === 'number' ? value : Number(value)
}

function stringField(row: object, key: string) {
  const value: unknown = Reflect.get(row, key)
  return typeof value === 'string' ? value : ''
}

/** Rows of `ConvertTo-Json` output: one object when there is one process, else an array. */
export function parseWindowsProcesses(json: string) {
  const parsed: unknown = JSON.parse(json)
  const rows: unknown[] = Array.isArray(parsed) ? parsed : [parsed]
  return rows.flatMap((row) => {
    if (typeof row !== 'object' || row === null) return []
    const executable = stringField(row, 'ExecutablePath')
    const commandLine = stringField(row, 'CommandLine')
    return [
      {
        pid: numberField(row, 'ProcessId'),
        ppid: numberField(row, 'ParentProcessId'),
        rssBytes: numberField(row, 'WorkingSetSize'),
        command: commandLine === '' ? executable : commandLine,
      },
    ]
  })
}

/** Rows of `ps -A -o pid=,ppid=,rss=,args=`; `rss` is in KiB. */
export function parsePosixProcesses(output: string) {
  return output.split('\n').flatMap((line) => {
    const [, pid, ppid, rss, command] = POSIX_ROW.exec(line) ?? []
    if (pid === undefined || ppid === undefined || rss === undefined) return []
    return [
      { pid: Number(pid), ppid: Number(ppid), rssBytes: Number(rss) * KIB, command: command ?? '' },
    ]
  })
}

export function listProcesses(platform: NodeJS.Platform = process.platform) {
  if (platform === 'win32') {
    const json = execFileSync('powershell.exe', ['-NoProfile', '-Command', WINDOWS_PROCESSES], {
      encoding: 'utf8',
      maxBuffer: EXEC_BUFFER_BYTES,
      windowsHide: true,
    })
    return parseWindowsProcesses(json)
  }
  const output = execFileSync('ps', ['-A', '-ww', '-o', 'pid=,ppid=,rss=,args='], {
    encoding: 'utf8',
    maxBuffer: EXEC_BUFFER_BYTES,
  })
  return parsePosixProcesses(output)
}

function comparable(value: string) {
  return value.replaceAll('\\', '/').toLowerCase()
}

/**
 * The app's processes: the roots (the launched process) and every process whose command line
 * names one of `installPaths`, each with its descendants. `excludePids` (the measuring script
 * itself) never count.
 */
export function selectAppProcesses(
  rows: readonly ProcessRow[],
  input: {
    readonly rootPids: readonly number[]
    readonly installPaths: readonly string[]
    readonly excludePids?: readonly number[]
  },
) {
  const excluded = new Set(input.excludePids ?? [])
  const needles = input.installPaths.map(comparable).filter((needle) => needle !== '')
  const children = new Map<number, number[]>()
  for (const row of rows) children.set(row.ppid, [...(children.get(row.ppid) ?? []), row.pid])
  const byPid = new Map(rows.map((row) => [row.pid, row]))
  const named = rows.filter((row) =>
    needles.some((needle) => comparable(row.command).includes(needle)),
  )
  const pending = [...input.rootPids, ...named.map((row) => row.pid)]
  const seen = new Set<number>()
  while (pending.length > 0) {
    const pid = pending.pop()
    if (pid === undefined || seen.has(pid) || excluded.has(pid)) continue
    seen.add(pid)
    pending.push(...(children.get(pid) ?? []))
  }
  return [...seen].flatMap((pid) => {
    const row = byPid.get(pid)
    return row === undefined ? [] : [row]
  })
}

/**
 * The processes of one app this script launched, followed by ancestry: a process is the app's when
 * it descends from a process the script started for it, and it stays the app's once its parent has
 * exited. No command line is matched, so a process that only names the app's directory, or runs
 * the same Electron for someone else, is never counted or stopped.
 *
 * Each `observe` reads the process table once. Call it while the window still runs: the Session
 * Host is the window's child until the window quits, and is not found after that.
 *
 * A process id seen with another command line is taken for another process that was given the id,
 * and is followed again only as the child of a process still followed. So a process that replaces
 * its command line after its parent exited is no longer followed: leaving it running is the safe
 * side of that guess, since what is followed is killed.
 */
export class AppProcessTracker {
  /** Each process of the app with its command line, `null` until it is first seen. */
  private readonly known = new Map<number, string | null>()
  private readonly list: () => readonly ProcessRow[]
  private last: readonly ProcessRow[] = []

  constructor(list: () => readonly ProcessRow[] = listProcesses) {
    this.list = list
  }

  /** Follows a process this script started for the app, and what it starts. */
  follow(pid: number | undefined) {
    if (pid !== undefined && !this.known.has(pid)) this.known.set(pid, null)
  }

  /** The app's processes running now. */
  observe() {
    const rows = this.list()
    const byPid = new Map(rows.map((row) => [row.pid, row]))
    for (const [pid, command] of this.known) {
      const row = byPid.get(pid)
      // It exited, or exited and another process was given its id.
      if (row === undefined || (command !== null && command !== row.command)) this.known.delete(pid)
    }
    const children = new Map<number, number[]>()
    for (const row of rows) children.set(row.ppid, [...(children.get(row.ppid) ?? []), row.pid])
    const pending = [...this.known.keys()]
    for (let pid = pending.pop(); pid !== undefined; pid = pending.pop()) {
      const row = byPid.get(pid)
      if (row === undefined) continue
      this.known.set(pid, row.command)
      for (const child of children.get(pid) ?? []) {
        if (!this.known.has(child)) pending.push(child)
      }
    }
    this.last = rows.filter((row) => this.known.has(row.pid))
    return this.last
  }

  /**
   * `observe` for a cleanup, which must go on to stop the window and remove its files: the
   * processes last seen when the process table cannot be read.
   */
  observeOrLast() {
    try {
      return this.observe()
    } catch (error) {
      console.error(`The process table could not be read: ${String(error)}`)
      return this.last
    }
  }
}

/**
 * Where an Electron binary runs from: its `.app` bundle on macOS, its directory elsewhere. The
 * processes of an app run unpackaged on it are there, and what they start (a shell, git) is not.
 */
export function electronDistribution(
  electron: string,
  platform: NodeJS.Platform = process.platform,
) {
  const directory = path.dirname(electron)
  // <bundle>.app/Contents/MacOS/<binary>
  return platform === 'darwin' ? path.dirname(path.dirname(directory)) : directory
}

const CHROMIUM_TYPE = /--type=([\w-]+)/u
const UTILITY_SUB_TYPE = /--utility-sub-type=([\w.]+)/u

function chromiumRole(command: string) {
  const type = CHROMIUM_TYPE.exec(command)?.[1]
  if (type === undefined) return null
  if (type === 'renderer') return 'renderer'
  if (type === 'gpu-process') return 'gpu'
  if (type === 'crashpad-handler') return 'crashpad'
  if (type === 'zygote') return 'zygote'
  if (type !== 'utility') return 'utility'
  const subType = UTILITY_SUB_TYPE.exec(command)?.[1] ?? ''
  return subType.startsWith('network.') ? 'network' : 'utility'
}

const CLI_COMMANDS = /\s(?:run|host|hive|mcp|sessions)\s/u

/**
 * A coarse role per process. Chromium and CEF helpers carry `--type=`; the Session Host and the
 * embedding child are the app binary run with OpenWaggle's own arguments; WebKit's helpers are the
 * system webview; an AppImage's runtime launches the app. Any other process started from the
 * install is the app's main process (or a CLI command), and the rest are what the app started:
 * shells, git, MCP servers.
 */
export function processRole(command: string, installPaths: readonly string[]) {
  const chromium = chromiumRole(command)
  if (chromium !== null) return chromium
  if (isSessionHostCommandLine(command)) return 'session-host'
  if (command.includes('transformersPath')) return 'embedding'
  if (/WebKit(?:Web|Network)Process|msedgewebview2/u.test(command)) return 'webview'
  if (/crashpad_handler/u.test(command)) return 'crashpad'
  if (/\.AppImage(?:\s|$)/u.test(command)) return 'launcher'
  const fromInstall = installPaths
    .map(comparable)
    .some((needle) => needle !== '' && comparable(command).includes(needle))
  if (!fromInstall) return 'child'
  return CLI_COMMANDS.test(` ${command} `) ? 'cli' : 'main'
}

export function appMemory(rows: readonly ProcessRow[], installPaths: readonly string[]) {
  const byRole: Partial<Record<ProcessRole, RoleTotal>> = {}
  const processes = rows.map((row) => {
    const role = processRole(row.command, installPaths)
    const total = byRole[role] ?? { count: 0, rssBytes: 0 }
    byRole[role] = { count: total.count + 1, rssBytes: total.rssBytes + row.rssBytes }
    const kind = [CHROMIUM_TYPE.exec(row.command)?.[1], UTILITY_SUB_TYPE.exec(row.command)?.[1]]
      .filter((part) => part !== undefined)
      .join(':')
    const entry: AppProcessMemory = {
      pid: row.pid,
      ppid: row.ppid,
      role,
      kind,
      rssBytes: row.rssBytes,
    }
    return entry
  })
  const memory: AppMemory = {
    rssBytes: rows.reduce((sum, row) => sum + row.rssBytes, 0),
    processCount: rows.length,
    byRole,
    processes,
  }
  return memory
}

/** One sample of the running app's memory. */
export function sampleAppMemory(input: {
  readonly rootPids: readonly number[]
  readonly installPaths: readonly string[]
}) {
  const rows = selectAppProcesses(listProcesses(), { ...input, excludePids: [process.pid] })
  return appMemory(rows, input.installPaths)
}
