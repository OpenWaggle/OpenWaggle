import { type ChildProcess, spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import { describe, expect, it, onTestFinished } from 'vitest'
import { runPlatformEffect } from '../../../platform/platform-services'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { readProcessGroupTable } from '../process-group-table'
import { reapToolProcessGroupsLeftByDeadHost } from '../tool-process-group-reaper'
import { writeToolProcessGroupRecord } from '../tool-process-group-records'

const WAIT_STEP_MS = 50
const WAIT_LIMIT_MS = 10_000
/** How long a group the reaper spared is watched for a kill. */
const SPARED_GROUP_WAIT_MS = 500

/** The processes in group `pgid` now, from the real process table. */
async function groupMembers(pgid: number) {
  const table = await runPlatformEffect(readProcessGroupTable(Date.now))
  if (table === null) throw new Error('ps did not answer')
  return table.filter((member) => member.pgid === pgid)
}

async function waitUntil(condition: () => Promise<boolean>) {
  const deadline = Date.now() + WAIT_LIMIT_MS
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error('timed out')
    await new Promise((resolve) => setTimeout(resolve, WAIT_STEP_MS))
  }
}

/**
 * A shell that leads its own process group, as Pi starts the bash tool's, running `script`. Its
 * group is killed when the test ends, whatever the test did.
 */
async function startToolGroup(script: string) {
  const shell = spawn('/bin/sh', ['-c', script], { detached: true, stdio: 'ignore' })
  await new Promise<void>((resolve, reject) => {
    shell.once('spawn', resolve)
    shell.once('error', reject)
  })
  const pgid = shell.pid
  if (pgid === undefined) throw new Error('the shell has no pid')
  onTestFinished(() => {
    try {
      process.kill(-pgid, 'SIGKILL')
    } catch {
      // Already reaped.
    }
  })
  return { pgid, recordedAt: Date.now(), shell }
}

/** The ids of the processes in group `pgid`, in order. */
async function groupPids(pgid: number) {
  return (await groupMembers(pgid)).map((member) => member.pid).toSorted((a, b) => a - b)
}

/** Whether `child` exits within `ms`: a group the reaper killed takes its shell along. */
function exitsWithin(child: ChildProcess, ms: number) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true)
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), ms)
    child.once('exit', () => {
      clearTimeout(timer)
      resolve(true)
    })
  })
}

/** What the next Host's start does with the folder a dead Host left. */
function reapAsNextHost(directory: string) {
  return runPlatformEffect(
    reapToolProcessGroupsLeftByDeadHost({ directory, platform: process.platform, now: Date.now }),
  )
}

// Process groups are POSIX: Windows records none and the reaper does nothing there.
describe.skipIf(process.platform === 'win32')(
  'the next Session Host start kills the tool process groups a dead Host left',
  () => {
    it('kills a recorded shell and the command it runs', async () => {
      const directory = await temporaryTestDirectory('ow-tool-groups-')
      const group = await startToolGroup('sleep 60 & sleep 60; wait')
      await runPlatformEffect(
        writeToolProcessGroupRecord(directory, {
          pgid: group.pgid,
          recordedAt: group.recordedAt,
          hostPid: 999_999,
        }),
      )
      await waitUntil(async () => (await groupMembers(group.pgid)).length >= 3)

      await reapAsNextHost(directory)

      await waitUntil(async () => (await groupMembers(group.pgid)).length === 0)
      expect(await fs.readdir(directory)).toEqual([])
    })

    it('leaves a recorded group alone once its shell has exited', async () => {
      const directory = await temporaryTestDirectory('ow-tool-groups-')
      const group = await startToolGroup('sleep 60 & exit 0')
      await runPlatformEffect(
        writeToolProcessGroupRecord(directory, {
          pgid: group.pgid,
          recordedAt: group.recordedAt,
          hostPid: 999_999,
        }),
      )
      await waitUntil(async () => {
        const members = await groupMembers(group.pgid)
        return members.length === 1 && members[0]?.pid !== group.pgid
      })
      const before = await groupPids(group.pgid)

      await reapAsNextHost(directory)

      // The orphaned `sleep` is init's to reap: a killed one leaves the table within this wait.
      await new Promise((resolve) => setTimeout(resolve, SPARED_GROUP_WAIT_MS))
      expect(await groupPids(group.pgid)).toEqual(before)
      expect(await fs.readdir(directory)).toEqual([])
    })

    it('leaves a running group alone whose leader started long after the record', async () => {
      const directory = await temporaryTestDirectory('ow-tool-groups-')
      // A shell that waits on its command, so the group is the shell and `sleep` on every `sh`:
      // with one command, macOS's bash execs it in place, and Linux CI showed two members.
      const group = await startToolGroup('sleep 60 & wait')
      await waitUntil(async () => (await groupMembers(group.pgid)).length === 2)
      const before = await groupPids(group.pgid)
      // A record from an hour ago: the live process with this id is not the recorded one.
      await runPlatformEffect(
        writeToolProcessGroupRecord(directory, {
          pgid: group.pgid,
          recordedAt: group.recordedAt - 3_600_000,
          hostPid: 999_999,
        }),
      )

      await reapAsNextHost(directory)

      expect(await exitsWithin(group.shell, SPARED_GROUP_WAIT_MS)).toBe(false)
      expect(await groupPids(group.pgid)).toEqual(before)
      expect(await fs.readdir(directory)).toEqual([])
    })
  },
)
