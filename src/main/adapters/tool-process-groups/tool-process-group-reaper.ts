/**
 * Kills the tool process groups a Session Host that died mid-call left running. Pi starts each
 * shell of the agent's bash tool as the leader of its own process group, so a Host killed with
 * SIGKILL takes none of them along: a `sleep` or a dev server keeps running with ppid 1. So does
 * each command Effect's spawner starts for the Host itself, detached by default on POSIX, and each
 * stdio MCP server, which pi-mcp starts detached. The Host records each group while it lives
 * (`tool-process-group-tracker.ts`); the next Host, once it owns the profile and before any Run
 * starts, kills every recorded group that still runs.
 *
 * A process id can be reused once its process has gone, so a group is killed only while its
 * leader is the recorded shell by its start time, as the Node Host's lock judges its owner. A
 * group whose leader has gone is left alone: a new process that took the id as its own group and
 * exited, as a daemon's double fork does, leaves members that started after the record just as
 * the recorded shell's would, so nothing tells the two apart. Little escapes: Pi ends a call
 * 100 ms after its shell exits, and its record with it, and Effect stops a command's group when
 * its scope closes, usually just after the command exits, so a leaderless recorded group is rare.
 */
import * as Effect from 'effect/Effect'
import { createLogger } from '../../logger'
import { describeError } from '../../utils/describe-error'
import { type ProcessGroupMember, readProcessGroupTable } from './process-group-table'
import {
  isToolProcessGroupId,
  listToolProcessGroupRecords,
  removeToolProcessGroupRecord,
  type ToolProcessGroupRecord,
} from './tool-process-group-records'

const logger = createLogger('session-host/tool-process-groups')

/**
 * How far a process's start may lie from its record and still be the recorded one: `ps` gives
 * whole seconds, and the record is written as the shell starts.
 */
export const TOOL_GROUP_START_TOLERANCE_MS = 5000

function startedWithRecord(startedAt: number, record: ToolProcessGroupRecord) {
  return Math.abs(startedAt - record.recordedAt) <= TOOL_GROUP_START_TOLERANCE_MS
}

const KILL = 'kill'
/** No process is in the group any more. */
const GONE = 'gone'
/** The group id now names processes that are not the recorded ones, or whose start is unknown. */
const NOT_RECORDED_GROUP = 'not-recorded-group'
/** The group's leader has gone, so its members cannot be told from those of a reused id. */
const LEADERLESS = 'leaderless'

/**
 * Whether the recorded group still runs and is surely the recorded one: `kill`, `gone`, a group
 * that is not ours, or one without its leader, which is left alone.
 */
export function judgeLeftoverToolGroup(
  record: ToolProcessGroupRecord,
  table: readonly ProcessGroupMember[],
) {
  const members = table.filter((member) => member.pgid === record.pgid)
  if (members.length === 0) return GONE
  const leader = members.find((member) => member.pid === record.pgid)
  if (!leader) return LEADERLESS
  return leader.startedAt !== null && startedWithRecord(leader.startedAt, record)
    ? KILL
    : NOT_RECORDED_GROUP
}

/** SIGKILL to the whole group; false when it no longer exists or may not be signalled. */
export type KillProcessGroup = (pgid: number) => boolean

export const killProcessGroup: KillProcessGroup = (pgid) => {
  if (!isToolProcessGroupId(pgid)) return false
  try {
    process.kill(-pgid, 'SIGKILL')
    return true
  } catch {
    return false
  }
}

/** Kills a recorded group that is still the recorded one, and logs what it found. */
function settleRecord(
  file: string,
  record: ToolProcessGroupRecord | null,
  table: readonly ProcessGroupMember[],
  kill: KillProcessGroup,
) {
  if (record === null) {
    logger.warn('Removed an unreadable tool process group record', { file })
    return
  }
  const verdict = judgeLeftoverToolGroup(record, table)
  if (verdict === GONE) return
  const group = { pgid: record.pgid, hostPid: record.hostPid }
  if (verdict === NOT_RECORDED_GROUP) {
    logger.info('Left a process group alone: its id now names other processes', group)
    return
  }
  if (verdict === LEADERLESS) {
    logger.info(
      'Left a process group alone: its leader has gone, so its id may name other processes',
      group,
    )
    return
  }
  logger.info('Killed a tool process group a stopped Session Host left running', {
    ...group,
    killed: kill(record.pgid),
  })
}

export interface ReapToolProcessGroupsInput {
  readonly directory: string
  readonly platform: NodeJS.Platform
  readonly now: () => number
  readonly readTable?: (now: () => number) => Effect.Effect<readonly ProcessGroupMember[] | null>
  readonly kill?: KillProcessGroup
}

/**
 * Kills the recorded groups that still run and removes their records. A record whose group is
 * gone, or whose id another process took, is removed too. When the process table cannot be read
 * every record is kept for the next start. Never fails: a Host starts whatever this finds.
 * Windows has no process groups and records none.
 */
export const reapToolProcessGroupsLeftByDeadHost = (input: ReapToolProcessGroupsInput) =>
  Effect.gen(function* () {
    if (input.platform === 'win32') return
    const records = yield* listToolProcessGroupRecords(input.directory)
    if (records.length === 0) return
    const table = yield* input.readTable
      ? input.readTable(input.now)
      : readProcessGroupTable(input.now)
    if (table === null) {
      logger.warn('Could not read the process table; kept the tool process group records', {
        records: records.length,
      })
      return
    }
    const kill = input.kill ?? killProcessGroup
    for (const { file, record } of records) {
      settleRecord(file, record, table, kill)
      yield* removeToolProcessGroupRecord(file)
    }
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        logger.warn('Could not reap the tool process groups of a stopped Session Host', {
          error: describeError(error),
        })
      }),
    ),
  )
