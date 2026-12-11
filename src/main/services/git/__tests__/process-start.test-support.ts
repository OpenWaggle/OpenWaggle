const LINUX_START = /^(linux:[\da-f-]+):\d+$/u
const WINDOWS_START = /^windows:\d+$/u

const SHAPES: Partial<Record<NodeJS.Platform, RegExp>> = {
  linux: /^linux:[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}:\d+$/u,
  win32: WINDOWS_START,
}

/**
 * What the system's word on a process's start looks like here: a count of ticks and the
 * machine's start on Linux, a count of steps since 1601 on Windows, else the time `ps` prints.
 */
export const SYSTEM_START_SHAPE =
  SHAPES[process.platform] ?? /^\w{3} \w{3} [ \d]\d \d\d:\d\d:\d\d \d{4}$/u

/**
 * A start no running process has, of the kind `start` is: the same machine start and another
 * count on Linux, another count on Windows, another time elsewhere. A lock or a record that names it with a running
 * process's number is one whose writer ended and whose number another program has now.
 */
export function anotherStartThan(start: string | null) {
  const linux = LINUX_START.exec(start ?? '')
  if (linux) return `${linux[1] ?? ''}:1`
  return WINDOWS_START.test(start ?? '') ? 'windows:1' : 'Thu Jan  1 00:00:01 2026'
}
