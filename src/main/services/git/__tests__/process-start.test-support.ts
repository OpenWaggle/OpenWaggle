const LINUX_START = /^(linux:[\da-f-]+):\d+$/u

/** What the system's word on a process's start looks like here: a count on Linux, else a time. */
export const SYSTEM_START_SHAPE =
  process.platform === 'linux'
    ? /^linux:[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}:\d+$/u
    : /^\w{3} \w{3} [ \d]\d \d\d:\d\d:\d\d \d{4}$/u

/**
 * A start no running process has, of the kind `start` is: the same machine start and another
 * count on Linux, another time elsewhere. A lock or a record that names it with a running
 * process's number is one whose writer ended and whose number another program has now.
 */
export function anotherStartThan(start: string | null) {
  const linux = LINUX_START.exec(start ?? '')
  return linux ? `${linux[1] ?? ''}:1` : 'Thu Jan  1 00:00:01 2026'
}
