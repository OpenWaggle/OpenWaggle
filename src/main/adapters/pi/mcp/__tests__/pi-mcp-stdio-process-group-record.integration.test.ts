import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it, onTestFinished } from 'vitest'
import { runPlatformEffect } from '../../../../platform/platform-services'
import { temporaryTestDirectory } from '../../../../test-support/temporary-test-directory'
import { readProcessGroupTable } from '../../../tool-process-groups/process-group-table'
import { reapToolProcessGroupsLeftByDeadHost } from '../../../tool-process-groups/tool-process-group-reaper'
import { parseToolProcessGroupRecord } from '../../../tool-process-groups/tool-process-group-records'
import {
  startRecordingToolProcessGroups,
  stopRecordingToolProcessGroups,
} from '../../../tool-process-groups/tool-process-group-tracker'
import { openPiMcpUpstream } from '../pi-mcp-upstream'

const WAIT_STEP_MS = 50
const WAIT_LIMIT_MS = 10_000

afterEach(stopRecordingToolProcessGroups)

async function waitFor<T>(read: () => Promise<T | undefined>) {
  const deadline = Date.now() + WAIT_LIMIT_MS
  while (true) {
    const value = await read()
    if (value !== undefined) return value
    if (Date.now() > deadline) throw new Error('timed out')
    await new Promise((resolve) => setTimeout(resolve, WAIT_STEP_MS))
  }
}

async function groupMembers(pgid: number) {
  const table = await runPlatformEffect(readProcessGroupTable(Date.now))
  return (table ?? []).filter((member) => member.pgid === pgid)
}

async function onlyRecord(directory: string) {
  const names = await fs.readdir(directory).catch(() => [])
  const [name] = names
  if (names.length !== 1 || name === undefined) return undefined
  return (
    parseToolProcessGroupRecord(await fs.readFile(path.join(directory, name), 'utf8')) ?? undefined
  )
}

/** A stdio server that never answers, with a child of its own, as a package runner leaves one. */
async function startStdioServer() {
  const upstream = openPiMcpUpstream({
    entry: {
      name: 'sleeper',
      config: { command: '/bin/sh', args: ['-c', 'sleep 60 & sleep 60; wait'] },
      source: 'test',
      scope: 'global',
    },
    transport: 'stdio',
    cwd: process.cwd(),
    authProvider: undefined,
  })
  await upstream.transport.start()
  onTestFinished(async () => {
    await upstream.transport.close().catch(() => undefined)
    await upstream.close?.()
  })
  return upstream
}

// Process groups are POSIX: Windows records none.
describe.skipIf(process.platform === 'win32')("a stdio MCP server's process group", () => {
  it('is recorded while the server lives and gone from the records once it is closed', async () => {
    const directory = await temporaryTestDirectory('ow-mcp-groups-')
    startRecordingToolProcessGroups(directory, process.platform)
    const upstream = await startStdioServer()
    const record = await waitFor(() => onlyRecord(directory))
    expect((await groupMembers(record.pgid)).some((member) => member.pid === record.pgid)).toBe(
      true,
    )

    await upstream.transport.close()
    await upstream.close?.()

    expect(await fs.readdir(directory)).toEqual([])
  })

  it('is killed by the next Host when the Host serving it dies', async () => {
    const directory = await temporaryTestDirectory('ow-mcp-groups-')
    startRecordingToolProcessGroups(directory, process.platform)
    await startStdioServer()
    const record = await waitFor(() => onlyRecord(directory))
    await waitFor(async () => ((await groupMembers(record.pgid)).length === 3 ? true : undefined))

    // The record is what a Host killed now would leave; the next Host's start reaps it.
    await runPlatformEffect(
      reapToolProcessGroupsLeftByDeadHost({
        directory,
        platform: process.platform,
        now: Date.now,
      }),
    )

    await waitFor(async () => ((await groupMembers(record.pgid)).length === 0 ? true : undefined))
    expect(await fs.readdir(directory)).toEqual([])
  })
})
