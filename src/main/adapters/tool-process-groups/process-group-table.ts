/**
 * Every process on a POSIX machine with its process group and the time it started, from one
 * `ps` call, to judge the tool process groups a dead Session Host left
 * (`tool-process-group-reaper.ts`). The start time comes from `ps -o etime=` as the Node Host's
 * lock reads it (`node-process-start-time.ts`).
 */
import * as Effect from 'effect/Effect'
import * as ChildProcess from 'effect/process/ChildProcess'
import { runBoundedCommand } from '../bounded-command'
import { parseElapsedSeconds } from '../node-host/node-process-start-time'

const TABLE_TIMEOUT_MS = 10_000
/** A table of every process; a machine with tens of thousands of processes fits. */
const TABLE_OUTPUT_BYTES = 8 * 1024 * 1024
const ERROR_OUTPUT_BYTES = 4096
const MS_PER_SECOND = 1000
const DECIMAL_RADIX = 10

export interface ProcessGroupMember {
  readonly pid: number
  readonly pgid: number
  /** Epoch ms; null when `ps` printed an elapsed time it could not read. */
  readonly startedAt: number | null
}

/** The `ps` call: every process (`-A`), with no header, in the C locale. */
export const PROCESS_GROUP_TABLE_COMMAND = {
  command: 'ps',
  args: ['-A', '-o', 'pid=,pgid=,etime='],
} as const

/** The table `ps` printed at `now`; a line it cannot read is left out. */
export function parseProcessGroupTable(stdout: string, now: number) {
  const members: ProcessGroupMember[] = []
  for (const line of stdout.split('\n')) {
    const parts = /^\s*(\d+)\s+(\d+)\s+(\S+)\s*$/u.exec(line)
    if (!parts) continue
    const [, pid = '', pgid = '', elapsedText = ''] = parts
    const elapsed = parseElapsedSeconds(elapsedText)
    members.push({
      pid: Number.parseInt(pid, DECIMAL_RADIX),
      pgid: Number.parseInt(pgid, DECIMAL_RADIX),
      startedAt: elapsed === null ? null : now - elapsed * MS_PER_SECOND,
    })
  }
  return members
}

/** The process table, or null when `ps` did not answer in full. */
export const readProcessGroupTable = (now: () => number) =>
  runBoundedCommand(
    ChildProcess.make(PROCESS_GROUP_TABLE_COMMAND.command, PROCESS_GROUP_TABLE_COMMAND.args, {
      // As for the lock's start time: the C locale, and the rest of the environment for PATH.
      env: { LC_ALL: 'C' },
      extendEnv: true,
      stdin: 'ignore',
    }),
    {
      timeoutMs: TABLE_TIMEOUT_MS,
      stdout: { limit: TABLE_OUTPUT_BYTES, past: 'stop' },
      stderr: { limit: ERROR_OUTPUT_BYTES, past: 'tail' },
    },
  ).pipe(
    Effect.map(({ stdout, end }) =>
      end._tag === 'Exited' && end.code === 0 ? parseProcessGroupTable(stdout, now()) : null,
    ),
  )
