import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runPlatformEffect } from '../../../../platform/platform-services'
import { temporaryTestDirectory } from '../../../../test-support/temporary-test-directory'
import { readProcessGroupTable } from '../../../tool-process-groups/process-group-table'
import { reapToolProcessGroupsLeftByDeadHost } from '../../../tool-process-groups/tool-process-group-reaper'
import { parseToolProcessGroupRecord } from '../../../tool-process-groups/tool-process-group-records'
import {
  startRecordingToolProcessGroups,
  stopRecordingToolProcessGroups,
} from '../../../tool-process-groups/tool-process-group-tracker'
import { recordedProcessGroupOperations } from '../recorded-process-group-operations'

const WAIT_STEP_MS = 50
const WAIT_LIMIT_MS = 10_000
const SIGKILL_EXIT_CODE = 128 + 9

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
  const record = parseToolProcessGroupRecord(await fs.readFile(path.join(directory, name), 'utf8'))
  return record ?? undefined
}

// POSIX only: Windows has no process groups. Node only: Bun does not announce child processes on
// node:diagnostics_channel, and the Session Host runs on Node (the Node runtime tiers run this).
describe.skipIf(process.platform === 'win32' || 'bun' in process.versions)(
  "the bash tool's process group while a call runs",
  () => {
    it('is recorded while the call runs and gone from the records once it ends', async () => {
      const directory = path.join(await temporaryTestDirectory('ow-tool-groups-'), 'groups')
      startRecordingToolProcessGroups(directory, process.platform)
      const output: string[] = []

      const result = await recordedProcessGroupOperations().exec('echo $$', process.cwd(), {
        onData: (data) => output.push(data.toString()),
      })

      expect(result.exitCode).toBe(0)
      expect(await fs.readdir(directory)).toEqual([])
      expect(Number(output.join('').trim())).toBeGreaterThan(1)
    })

    it('is killed by the next Host when the Host running the call dies', async () => {
      const directory = await temporaryTestDirectory('ow-tool-groups-')
      startRecordingToolProcessGroups(directory, process.platform)
      const controller = new AbortController()
      const call = recordedProcessGroupOperations().exec('sleep 60; echo done', process.cwd(), {
        onData: () => undefined,
        signal: controller.signal,
      })
      // Pi answers a shell killed by a signal with 128 + its number; an abort rejects.
      const settled = call.then(
        (result) => result.exitCode,
        () => 'aborted',
      )
      try {
        const record = await waitFor(() => onlyRecord(directory))
        const leader = (await groupMembers(record.pgid)).find(
          (member) => member.pid === record.pgid,
        )
        expect(leader).toBeDefined()

        // The record is what a Host killed now would leave; the next Host's start reaps it.
        await runPlatformEffect(
          reapToolProcessGroupsLeftByDeadHost({
            directory,
            platform: process.platform,
            now: Date.now,
          }),
        )

        expect(await settled).toBe(SIGKILL_EXIT_CODE)
        expect(await groupMembers(record.pgid)).toEqual([])
        expect(await fs.readdir(directory)).toEqual([])
      } finally {
        controller.abort()
        await settled
      }
    })
  },
)
