import fs from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import * as ChildProcess from 'effect/process/ChildProcess'
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner'
import { afterEach, describe, expect, it, onTestFinished } from 'vitest'
import { runPlatformEffect } from '../../../platform/platform-services'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { readProcessGroupTable } from '../process-group-table'
import { reapToolProcessGroupsLeftByDeadHost } from '../tool-process-group-reaper'
import { parseToolProcessGroupRecord } from '../tool-process-group-records'
import {
  startRecordingToolProcessGroups,
  stopRecordingToolProcessGroups,
} from '../tool-process-group-tracker'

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

/** A command run to its end through the platform spawner, as Host code runs one. */
function runCommand(command: ChildProcess.Command) {
  return runPlatformEffect(
    Effect.scoped(
      Effect.gen(function* () {
        const spawner = yield* ChildProcessSpawner
        const handle = yield* spawner.spawn(command)
        return yield* handle.exitCode
      }),
    ),
  )
}

// Process groups are POSIX: Windows records none.
describe.skipIf(process.platform === 'win32')(
  'the process group of a command the Host starts through the platform spawner',
  () => {
    it('is recorded while the command runs and gone from the records once it ends', async () => {
      const directory = path.join(await temporaryTestDirectory('ow-host-groups-'), 'groups')
      startRecordingToolProcessGroups(directory, process.platform)

      await runCommand(ChildProcess.make('/bin/sh', ['-c', 'exit 0']))

      expect(await fs.readdir(directory)).toEqual([])
    })

    it('is killed by the next Host when the Host running the command dies', async () => {
      const directory = await temporaryTestDirectory('ow-host-groups-')
      startRecordingToolProcessGroups(directory, process.platform)
      const settled = runCommand(
        ChildProcess.make('/bin/sh', ['-c', 'sleep 60 & sleep 60; wait']),
      ).then(
        () => 'exited',
        () => 'killed',
      )

      const record = await waitFor(() => onlyRecord(directory))
      onTestFinished(() => {
        try {
          process.kill(-record.pgid, 'SIGKILL')
        } catch {
          // Already reaped.
        }
      })
      const members = await waitFor(async () => {
        const found = await groupMembers(record.pgid)
        return found.length === 3 ? found : undefined
      })
      expect(members.some((member) => member.pid === record.pgid)).toBe(true)

      // The record is what a Host killed now would leave; the next Host's start reaps it.
      await runPlatformEffect(
        reapToolProcessGroupsLeftByDeadHost({
          directory,
          platform: process.platform,
          now: Date.now,
        }),
      )

      expect(await settled).toBe('killed')
      expect(await groupMembers(record.pgid)).toEqual([])
      expect(await fs.readdir(directory)).toEqual([])
    })

    it("records nothing for a command started in the Host's own group", async () => {
      const directory = path.join(await temporaryTestDirectory('ow-host-groups-'), 'groups')
      startRecordingToolProcessGroups(directory, process.platform)
      const settled = runCommand(
        ChildProcess.make('/bin/sh', ['-c', 'sleep 1'], { detached: false }),
      )

      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(await fs.readdir(directory).catch(() => [])).toEqual([])
      await settled
    })
  },
)
