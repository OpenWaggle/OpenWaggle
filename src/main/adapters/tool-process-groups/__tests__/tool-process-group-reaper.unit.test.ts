import fs from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { platformPath, runPlatformEffect } from '../../../platform/platform-services'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { type ProcessGroupMember, parseProcessGroupTable } from '../process-group-table'
import {
  judgeLeftoverToolGroup,
  reapToolProcessGroupsLeftByDeadHost,
  TOOL_GROUP_START_TOLERANCE_MS,
} from '../tool-process-group-reaper'
import {
  parseToolProcessGroupRecord,
  type ToolProcessGroupRecord,
  toolProcessGroupsDirectory,
  writeToolProcessGroupRecord,
} from '../tool-process-group-records'

const RECORDED_AT = Date.parse('2026-12-19T19:30:00.000Z')
const NOW = RECORDED_AT + 3_600_000
const record: ToolProcessGroupRecord = { pgid: 4242, recordedAt: RECORDED_AT, hostPid: 77 }

function member(pid: number, pgid: number, startedAt: number | null) {
  const row: ProcessGroupMember = { pid, pgid, startedAt }
  return row
}

describe('judging a tool process group a dead Session Host recorded', () => {
  it('kills the group while its leader is the shell that was recorded', () => {
    const table = [member(4242, 4242, RECORDED_AT + 900), member(4250, 4242, RECORDED_AT + 2000)]

    expect(judgeLeftoverToolGroup(record, table)).toBe('kill')
  })

  it('leaves a process alone that reused the leader id later or earlier', () => {
    const later = RECORDED_AT + TOOL_GROUP_START_TOLERANCE_MS + 1000
    const earlier = RECORDED_AT - TOOL_GROUP_START_TOLERANCE_MS - 1000

    expect(judgeLeftoverToolGroup(record, [member(4242, 4242, later)])).toBe('not-recorded-group')
    expect(judgeLeftoverToolGroup(record, [member(4242, 4242, earlier)])).toBe('not-recorded-group')
  })

  it('does not kill a leader whose start time could not be read', () => {
    expect(judgeLeftoverToolGroup(record, [member(4242, 4242, null)])).toBe('not-recorded-group')
  })

  it('leaves a group alone whose leader has gone, even when every member started after the record', () => {
    // The recorded shell's leftovers, or the children of a daemon that reused the id and exited.
    const table = [member(5000, 4242, RECORDED_AT + 30_000), member(5001, 4242, RECORDED_AT + 1)]

    expect(judgeLeftoverToolGroup(record, table)).toBe('leaderless')
  })

  it('leaves a leaderless group alone when a member is older than the record', () => {
    const table = [member(5000, 4242, RECORDED_AT - 600_000)]

    expect(judgeLeftoverToolGroup(record, table)).toBe('leaderless')
  })

  it('finds a group gone when no process is in it, whatever holds the id elsewhere', () => {
    // Pid 4242 lives on in another group: the recorded group itself has ended.
    const table = [member(4242, 1, RECORDED_AT + 100), member(9, 9, RECORDED_AT)]

    expect(judgeLeftoverToolGroup(record, table)).toBe('gone')
  })
})

describe("reading ps's process table", () => {
  it('reads pid, group and start, leaving out what it cannot read', () => {
    const table = parseProcessGroupTable(
      '    1     1 10-02:00:00\n 4242  4242       01:05\nnot a row\n 4250  4242 bad\n',
      NOW,
    )

    expect(table).toEqual([
      member(1, 1, NOW - (10 * 86_400 + 7200) * 1000),
      member(4242, 4242, NOW - 65_000),
      member(4250, 4242, null),
    ])
  })
})

describe('the record of a tool process group', () => {
  it('lives in the folder the data locations reference names', async () => {
    const root = path.join(path.sep, 'profile')
    const folder = path.relative(root, toolProcessGroupsDirectory(root, platformPath()))
    const reference = await fs.readFile(
      path.join(process.cwd(), 'website/src/content/docs/reference/data-locations.md'),
      'utf8',
    )

    expect(reference).toContain(`| \`${folder.split(path.sep).join('/')}/\` |`)
  })

  // Review 3 of #663: the row named only bash calls, while the Host records three kinds of group.
  it('is described in that reference for every kind of group the Host records', async () => {
    const root = path.join(path.sep, 'profile')
    const folder = path.relative(root, toolProcessGroupsDirectory(root, platformPath()))
    const reference = await fs.readFile(
      path.join(process.cwd(), 'website/src/content/docs/reference/data-locations.md'),
      'utf8',
    )
    const row = reference
      .split('\n')
      .find((line) => line.startsWith(`| \`${folder.split(path.sep).join('/')}/\` |`))

    // A bash call's shell (pi-bash-operations), a detached command of the Host's own
    // (process-group-spawns.ts) and a stdio MCP server (pi-mcp).
    for (const kind of ['`bash` tool call', 'runs detached for itself', 'MCP server']) {
      expect(row).toContain(kind)
    }
  })

  it('never reads a group id that would signal the Host or every process', () => {
    for (const pgid of [0, 1, -5, 4242.5]) {
      expect(
        parseToolProcessGroupRecord(
          JSON.stringify({ version: 1, pgid, recordedAt: RECORDED_AT, hostPid: 1 }),
        ),
      ).toBeNull()
    }
    expect(parseToolProcessGroupRecord('{"version":1,')).toBeNull()
  })
})

describe('reaping at the next Session Host start', () => {
  async function recordsIn(directory: string) {
    return fs.readdir(directory).catch(() => [])
  }

  function reap(
    directory: string,
    table: readonly ProcessGroupMember[] | null,
    platform: NodeJS.Platform = 'darwin',
  ) {
    const killed: number[] = []
    const run = runPlatformEffect(
      reapToolProcessGroupsLeftByDeadHost({
        directory,
        platform,
        now: () => NOW,
        readTable: () => Effect.succeed(table),
        kill: (pgid) => {
          killed.push(pgid)
          return true
        },
      }),
    )
    return run.then(() => killed)
  }

  it('kills the recorded groups still running and removes every record it judged', async () => {
    const directory = path.join(await temporaryTestDirectory('ow-tool-groups-'), 'groups')
    await runPlatformEffect(writeToolProcessGroupRecord(directory, record))
    await runPlatformEffect(
      writeToolProcessGroupRecord(directory, { ...record, pgid: 5151 }), // ended already
    )
    await runPlatformEffect(
      writeToolProcessGroupRecord(directory, { ...record, pgid: 6161 }), // id taken since
    )
    await fs.writeFile(path.join(directory, '7-torn.json'), '{"version":1,"pg')

    const killed = await reap(directory, [
      member(4242, 4242, RECORDED_AT + 200),
      member(6161, 6161, NOW - 1000),
    ])

    expect(killed).toEqual([4242])
    expect(await recordsIn(directory)).toEqual([])
  })

  it('keeps every record for the next start when the process table cannot be read', async () => {
    const directory = await temporaryTestDirectory('ow-tool-groups-')
    await runPlatformEffect(writeToolProcessGroupRecord(directory, record))

    expect(await reap(directory, null)).toEqual([])
    expect(await recordsIn(directory)).toHaveLength(1)
  })

  it('reads no table and kills nothing without records, or on Windows', async () => {
    const empty = path.join(await temporaryTestDirectory('ow-tool-groups-'), 'missing')
    expect(await reap(empty, [member(4242, 4242, RECORDED_AT)])).toEqual([])

    const directory = await temporaryTestDirectory('ow-tool-groups-')
    await runPlatformEffect(writeToolProcessGroupRecord(directory, record))
    expect(await reap(directory, [member(4242, 4242, RECORDED_AT)], 'win32')).toEqual([])
    expect(await recordsIn(directory)).toHaveLength(1)
  })
})
