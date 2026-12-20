/**
 * When a running process started, for the Node Host's lock file (ADR 0090): a lock whose process
 * id is alive but started after the lock was written names a process that reused a dead Host's
 * id. Every answer that cannot be read is `null`, which the lock treats as the owner still
 * running, so a reading that fails never lets two Hosts write.
 */
import * as Effect from 'effect/Effect'
import * as ChildProcess from 'effect/process/ChildProcess'
import { runBoundedCommand } from '../bounded-command'

const START_TIME_TIMEOUT_MS = 5000
const START_TIME_OUTPUT_BYTES = 4096
const SECONDS_PER_MINUTE = 60
const SECONDS_PER_HOUR = 3600
const SECONDS_PER_DAY = 86_400
const MS_PER_SECOND = 1000
const DECIMAL_RADIX = 10

/**
 * `ps -o etime=`'s elapsed time, `[[dd-]hh:]mm:ss`, in seconds; `null` for anything else. It is
 * the same on macOS, Linux's procps and BusyBox, and does not depend on the locale.
 */
export function parseElapsedSeconds(text: string) {
  const parts = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/u.exec(text.trim())
  if (!parts) return null
  const [, days = '0', hours = '0', minutes = '0', seconds = '0'] = parts
  return (
    Number.parseInt(days, DECIMAL_RADIX) * SECONDS_PER_DAY +
    Number.parseInt(hours, DECIMAL_RADIX) * SECONDS_PER_HOUR +
    Number.parseInt(minutes, DECIMAL_RADIX) * SECONDS_PER_MINUTE +
    Number.parseInt(seconds, DECIMAL_RADIX)
  )
}

/** The command that prints when `pid` started: its elapsed time on POSIX, its start on Windows. */
export function processStartCommand(platform: NodeJS.Platform, pid: number) {
  return platform === 'win32'
    ? {
        command: 'powershell.exe',
        args: [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `(Get-Process -Id ${String(pid)}).StartTime.ToUniversalTime().ToString('o')`,
        ],
      }
    : { command: 'ps', args: ['-o', 'etime=', '-p', String(pid)] }
}

/** The epoch ms `pid` started, from what `processStartCommand` printed at `now`; `null` if unreadable. */
export function startTimeFromOutput(platform: NodeJS.Platform, stdout: string, now: number) {
  if (platform === 'win32') {
    const started = Date.parse(stdout.trim())
    return Number.isNaN(started) ? null : started
  }
  const elapsed = parseElapsedSeconds(stdout)
  return elapsed === null ? null : now - elapsed * MS_PER_SECOND
}

/** Reads when `pid` started on the platform's child process spawner; never fails. */
export const readProcessStartTime = (input: {
  readonly platform: NodeJS.Platform
  readonly pid: number
  readonly now: () => number
}) => {
  const { command, args } = processStartCommand(input.platform, input.pid)
  return runBoundedCommand(
    ChildProcess.make(command, args, {
      // `ps` prints the same in every locale, but its errors need none. The rest of the
      // environment is kept: without PATH no `ps` is found, and without SystemRoot PowerShell
      // does not start.
      env: { LC_ALL: 'C' },
      extendEnv: true,
      stdin: 'ignore',
      windowsHide: true,
    }),
    {
      timeoutMs: START_TIME_TIMEOUT_MS,
      stdout: { limit: START_TIME_OUTPUT_BYTES, past: 'stop' },
      stderr: { limit: START_TIME_OUTPUT_BYTES, past: 'tail' },
    },
  ).pipe(
    Effect.map(({ stdout, end }) =>
      end._tag === 'Exited' && end.code === 0
        ? startTimeFromOutput(input.platform, stdout, input.now())
        : null,
    ),
  )
}
