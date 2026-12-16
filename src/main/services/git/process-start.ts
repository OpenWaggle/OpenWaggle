import {
  type ChildRunResult,
  exitedCleanly,
  runChildProcess,
} from '../../adapters/git/child-process-run.ts'
import { platformPath } from '../../platform/platform-services.ts'
import * as Effect from 'effect/Effect'
import { withFileSystem } from '../../platform/platform-file-errors.ts'

/*
 * When a process started, as the system tells it. A process number is given to another program
 * once its process has ended, so a number alone does not say that the process that wrote it down
 * is still running: the number together with the start does.
 *
 * The start has to read the same for as long as the process runs, whoever asks and whenever. On
 * Linux the time `ps` prints does not: it is the time the machine started, by the wall clock,
 * plus how long after that the process started, and the first moves whenever the wall clock is
 * set (NTP, a person, a virtual machine or WSL catching up). A lock's holder then read as another
 * process and its lock was taken over while it ran. Linux is asked for what does not move: how
 * many clock ticks after the machine started the process did, and which start of the machine
 * that was. macOS keeps the time itself with the process, so `ps` is right there.
 *
 * Windows has neither `ps` nor `/proc`, hands a number to another program soon after its process
 * ended, and lets Node ask no more than whether a number is in use. Without a start, a lock a
 * crashed OpenWaggle left was judged by its number alone, and every mutation waited its whole
 * limit for whatever program had that number. Windows PowerShell 5.1 is on every supported
 * Windows and reads the time the kernel keeps with the process: the moment it was created, which
 * no later change of the clock moves.
 */

const PS = '/bin/ps'
/** The same text for one process whoever asks: `ps` prints the time in the asker's zone. */
const SAME_FOR_EVERY_ASKER = { LC_ALL: 'C', TZ: 'UTC' }
const READ_LIMIT_MS = 5000

const LINUX_PROC = '/proc'
const LINUX_START = 'linux:'
const WINDOWS_START = 'windows:'
/** Field 22 of `/proc/<pid>/stat`, `starttime`, counted among the fields after the name. */
const START_TICKS_AFTER_NAME = 19

/**
 * A Linux process's start from the text of its `/proc/<pid>/stat` and of
 * `/proc/sys/kernel/random/boot_id`: the ticks between the machine's start and the process's,
 * and the name the kernel gave that start of the machine, so the same count after another start
 * is another process. Null for text that does not hold both.
 */
export function linuxProcessStart(stat: string, bootId: string) {
  // The second field is the program's name in brackets, and a name may hold spaces and brackets.
  const afterName = stat.slice(stat.lastIndexOf(')') + 1).trim()
  const ticks = afterName.split(/\s+/u)[START_TICKS_AFTER_NAME]
  const boot = bootId.trim()
  if (ticks === undefined || !/^\d+$/u.test(ticks) || !/^[\da-f-]+$/iu.test(boot)) return null
  return `${LINUX_START}${boot}:${ticks}`
}

/** Reads a Linux process's start below `proc`, which a test points at a folder of its own. */
export async function readLinuxProcessStart(pid: number, proc = LINUX_PROC) {
  const path = platformPath()
  const files = [
    path.join(proc, String(pid), 'stat'),
    path.join(proc, 'sys', 'kernel', 'random', 'boot_id'),
  ]
  const texts = await withFileSystem((fs) =>
    Effect.all(
      files.map((file) => fs.readFileString(file, 'utf8')),
      { concurrency: 'unbounded' },
    ),
  ).catch(() => null)
  return texts === null ? null : linuxProcessStart(texts[0] ?? '', texts[1] ?? '')
}

async function readStartWithPs(pid: number) {
  const run = await runChildProcess(PS, ['-o', 'lstart=', '-p', String(pid)], {
    env: SAME_FOR_EVERY_ASKER,
    timeoutMs: READ_LIMIT_MS,
  })
  const started = exitedCleanly(run) ? run.stdout.trim() : ''
  return started === '' ? null : started
}

/** A cold PowerShell takes a second or two to start; one that takes this long is given up on. */
const WINDOWS_READ_LIMIT_MS = 20_000

/**
 * Prints the process's creation time as a count of 100-nanosecond steps since 1601 in UTC, which
 * reads the same in every culture and time zone. Prints nothing, and an error on standard error,
 * when no such process runs or it may not be asked about.
 *
 * It names no cmdlet, only .NET types. The helper's environment has no `PSModulePath`, and there
 * Windows PowerShell takes 12 to 15 seconds to find a cmdlet whose module is not loaded yet
 * (`windows-user-only-security.ts`): with `ConvertFrom-Json` and `Get-Process` no answer came
 * within the limit. So the request is the process number itself, which needs no JSON reader.
 */
const WINDOWS_SCRIPT = [
  'param([string]$RequestJson)',
  "$ErrorActionPreference = 'Stop'",
  '$found = [System.Diagnostics.Process]::GetProcessById([int]$RequestJson)',
  '[Console]::Out.Write($found.StartTime.ToFileTimeUtc().ToString())',
].join('\n')

/** The start in what the Windows helper printed, `printed`, or null when that is no count. */
export function windowsProcessStart(printed: string) {
  return /^\d+$/u.test(printed) ? `${WINDOWS_START}${printed}` : null
}

/**
 * Asks Windows PowerShell, started as the Session Host's other helpers are: with nothing on its
 * command line for a behaviour shield to judge (`windows-powershell-helper.ts`). Those modules
 * are loaded here, on Windows and on first use, so a child script of the tests that imports this
 * file on another system needs none of what they import.
 *
 * Answers the start with everything the helper did, which a test on Windows shows when no start
 * was read: this cannot be tried on another system.
 */
export async function askWindowsProcessStart(pid: number) {
  const [{ getWindowsSecurityChildEnv }, helper] = await Promise.all([
    import('../../env.ts'),
    import('../../windows-powershell-helper.ts'),
  ])
  const env = getWindowsSecurityChildEnv()
  const command = helper.windowsPowerShellExecutable(env.SystemRoot)
  const askedAt = Date.now()
  const run = await runChildProcess(command, [...helper.WINDOWS_POWERSHELL_HELPER_ARGUMENTS], {
    env,
    input: helper.windowsPowerShellHelperInput(WINDOWS_SCRIPT, pid),
    timeoutMs: WINDOWS_READ_LIMIT_MS,
  })
  const { stdout, stderr } = run
  const isAnswered = exitedCleanly(run)
  const start = isAnswered
    ? windowsProcessStart(helper.windowsPowerShellHelperOutput(stdout))
    : null
  const failure = isAnswered ? null : helperFailure(run)
  return { start, command, tookMs: Date.now() - askedAt, stdout, stderr, failure }
}

/** How the Windows helper failed, for a test on Windows to show. */
function helperFailure(run: ChildRunResult) {
  const { exit, error, timedOut } = run
  const code = exit?._tag === 'Exited' ? exit.code : (error?.reason._tag ?? null)
  const signal = exit?._tag === 'Signaled' ? exit.signal : null
  const message =
    error?.message ??
    (timedOut
      ? `Windows PowerShell did not answer within ${String(WINDOWS_READ_LIMIT_MS)} ms`
      : `Windows PowerShell ended with ${signal ?? `code ${String(code)}`}`)
  return { message, code, killed: timedOut, signal }
}

async function readWindowsProcessStart(pid: number) {
  return (await askWindowsProcessStart(pid)).start
}

/**
 * When the process numbered `pid` started, or null when no such process runs or the system
 * cannot be asked: callers then go by the number alone. Two answers are compared as text, and
 * only with each other.
 */
export function readProcessStart(pid: number) {
  if (process.platform === 'linux') return readLinuxProcessStart(pid)
  return process.platform === 'win32' ? readWindowsProcessStart(pid) : readStartWithPs(pid)
}

let own: Promise<string | null> | undefined
/** When a reading of this process's start that found none is made again; 0 while none is due. */
let askAgainAt = 0
/** Asking can take the whole of its limit where the system does not answer: not at every mutation. */
const NO_START_STANDS_MS = 60_000

/**
 * When this process started. An answer is kept for as long as the process runs. A reading that
 * found none is kept for a minute and then made again: the system may have been too busy to
 * answer once, and a record without a start is judged by its number alone.
 */
export function ownProcessStart() {
  if (own !== undefined && (askAgainAt === 0 || Date.now() < askAgainAt)) return own
  askAgainAt = 0
  const reading = readProcessStart(process.pid).catch(() => null)
  own = reading
  void reading.then((start) => {
    if (start === null && own === reading) askAgainAt = Date.now() + NO_START_STANDS_MS
  })
  return reading
}

/** What a process writes down of itself, for another to find out later whether it still runs. */
export interface ProcessRecord {
  readonly pid: number
  /** The system's word on when it started; absent where the system cannot be asked. */
  readonly systemStart?: string
}

/** The record in `text`, as JSON, or null for text that holds none. */
export function parseProcessRecord(text: string) {
  try {
    const value: unknown = JSON.parse(text)
    if (typeof value !== 'object' || value === null) return null
    const pid: unknown = Reflect.get(value, 'pid')
    const systemStart: unknown = Reflect.get(value, 'systemStart')
    if (typeof pid !== 'number') return null
    const record: ProcessRecord = typeof systemStart === 'string' ? { pid, systemStart } : { pid }
    return record
  } catch {
    return null
  }
}

/** This process's record of itself. */
export async function ownProcessRecord() {
  const systemStart = await ownProcessStart()
  const record: ProcessRecord =
    systemStart === null ? { pid: process.pid } : { pid: process.pid, systemStart }
  return record
}

/** Which reader wrote a start: one reader's answer says nothing about another's. */
function readerOf(start: string) {
  if (start.startsWith(LINUX_START)) return 'linux'
  return start.startsWith(WINDOWS_START) ? 'windows' : 'ps'
}

/** Whether any process has the number `pid` now, by a signal that is not sent. */
export function isProcessThere(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // The process is there and belongs to someone else.
    return error instanceof Error && 'code' in error && error.code === 'EPERM'
  }
}

/**
 * Whether the process that wrote down `pid` and `systemStart` is still running. Without a start,
 * as an older version writes it, any process with that number counts. So it does for
 * a start this system reads another way: an OpenWaggle that read it with `ps` on Linux wrote a
 * time, and the count this one reads cannot be held against it.
 */
export async function isSameProcessRunning(writer: ProcessRecord) {
  if (!isProcessThere(writer.pid)) return false
  if (writer.systemStart === undefined) return true
  const now = await readProcessStart(writer.pid)
  // A start that cannot be read proves nothing: the process is taken to be running.
  if (now === null || readerOf(now) !== readerOf(writer.systemStart)) return true
  return now === writer.systemStart
}

/**
 * How long the system's word on a process's start stands for one that asks again and again.
 * Asking starts `ps` where there is no cheaper way, and a wait for a lock asks every 50 ms: twenty
 * a second, for as long as a commit's hooks run in the other process. On Windows it starts
 * PowerShell, which costs far more, so the word stands longer there.
 */
const START_STANDS_MS = process.platform === 'win32' ? 5000 : 1000

/** What one wait last learnt from the system about the process it waits for. */
export interface RunningWatch {
  /** The process that was found running, and when. */
  found: { readonly writer: ProcessRecord; readonly at: number } | null
}

/**
 * `isSameProcessRunning` for a caller that asks about one process again and again. The system is
 * asked when the process started once per `START_STANDS_MS`, and whenever the record is another.
 * In between, a process with the writer's number is the writer: the number goes to another
 * program only after the writer has ended, and the next asking finds that out.
 */
export async function isStillRunning(writer: ProcessRecord, watch: RunningWatch) {
  const { found } = watch
  const isSameWriter =
    found?.writer.pid === writer.pid && found.writer.systemStart === writer.systemStart
  if (found && isSameWriter && Date.now() - found.at < START_STANDS_MS) {
    return isProcessThere(writer.pid)
  }
  const isRunning = await isSameProcessRunning(writer)
  watch.found = isRunning ? { writer, at: Date.now() } : null
  return isRunning
}
