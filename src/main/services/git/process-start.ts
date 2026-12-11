import { execFile } from 'node:child_process'

/*
 * When a process started, as the system tells it. A process number is given to another program
 * once its process has ended, so a number alone does not say that the process that wrote it down
 * is still running: the number together with the start time does.
 */

const PS = '/bin/ps'
/** The same text for one process whoever asks: `ps` prints the time in the asker's zone. */
const SAME_FOR_EVERY_ASKER = { LC_ALL: 'C', TZ: 'UTC' }
const READ_LIMIT_MS = 5000

/**
 * When the process numbered `pid` started, to the second, or null when no such process runs or
 * the system cannot be asked. Two answers are compared as text, and only with each other. Windows
 * has no `ps`: there the answer is always null, and callers go by the number alone.
 */
export function readProcessStart(pid: number) {
  if (process.platform === 'win32') return Promise.resolve(null)
  return new Promise<string | null>((resolve) => {
    execFile(
      PS,
      ['-o', 'lstart=', '-p', String(pid)],
      { env: SAME_FOR_EVERY_ASKER, timeout: READ_LIMIT_MS },
      (error, stdout) => {
        const started = error ? '' : stdout.trim()
        resolve(started === '' ? null : started)
      },
    )
  })
}

let own: Promise<string | null> | undefined

/** When this process started, read once. */
export function ownProcessStart() {
  own ??= readProcessStart(process.pid)
  return own
}

/**
 * Whether the process that wrote down `pid` and `systemStart` is still running. Without a start
 * time, as an older version or Windows writes it, any process with that number counts.
 */
export async function isSameProcessRunning(writer: {
  readonly pid: number
  readonly systemStart?: string
}) {
  try {
    process.kill(writer.pid, 0)
  } catch (error) {
    // The process is there and belongs to someone else.
    if (!(error instanceof Error && 'code' in error && error.code === 'EPERM')) return false
  }
  if (writer.systemStart === undefined) return true
  const now = await readProcessStart(writer.pid)
  // A start that cannot be read proves nothing: the process is taken to be running.
  return now === null || now === writer.systemStart
}
