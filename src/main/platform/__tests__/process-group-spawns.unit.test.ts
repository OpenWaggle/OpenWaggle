import * as Effect from 'effect/Effect'
import * as ChildProcess from 'effect/process/ChildProcess'
import { ExitCode, make as makeSpawner } from 'effect/process/ChildProcessSpawner'
import { afterEach, describe, expect, it } from 'vitest'
import { fakeChildHandle } from '../../test-support/platform-doubles'
import {
  leadsOwnProcessGroup,
  observeProcessGroupSpawns,
  spawnerObservingProcessGroups,
} from '../process-group-spawns'

const PID = 4242

/** A spawner whose release, like Effect's Node one, stops the process when the scope closes. */
function fakeSpawner(events: string[]) {
  return makeSpawner(() =>
    Effect.acquireRelease(
      Effect.sync(() => {
        events.push('spawned')
        return fakeChildHandle({ pid: PID, status: { _tag: 'Exited', code: ExitCode(0) } })
      }),
      () => Effect.sync(() => events.push('group stopped')),
    ),
  )
}

function watch(events: string[]) {
  return observeProcessGroupSpawns((pid) => {
    events.push(`recorded ${String(pid)}`)
    return async () => {
      events.push(`record ended ${String(pid)}`)
    }
  })
}

let stopWatching: () => void = () => undefined
afterEach(() => stopWatching())

function runIn(platform: NodeJS.Platform, command: ChildProcess.Command, events: string[]) {
  const spawner = spawnerObservingProcessGroups(fakeSpawner(events), platform)
  return Effect.runPromise(
    Effect.scoped(Effect.tap(spawner.spawn(command), () => Effect.sync(() => events.push('ran')))),
  )
}

describe('the process groups the platform spawner starts', () => {
  it("records a detached command's group while its scope is open, until Effect stopped it", async () => {
    const events: string[] = []
    stopWatching = watch(events)

    await runIn('darwin', ChildProcess.make('sleep', ['60']), events)

    expect(events).toEqual([
      'spawned',
      `recorded ${String(PID)}`,
      'ran',
      'group stopped',
      `record ended ${String(PID)}`,
    ])
  })

  it('records nothing in the parent group, on Windows, or with no one watching', async () => {
    const events: string[] = []
    await runIn('linux', ChildProcess.make('sleep', ['60']), events)
    stopWatching = watch(events)
    await runIn('linux', ChildProcess.make('git', ['status'], { detached: false }), events)
    await runIn('win32', ChildProcess.make('sleep', ['60']), events)

    expect(events.filter((event) => event.startsWith('recorded'))).toEqual([])
  })

  it("follows Effect's own rule for who leads a group", () => {
    const sleep = ChildProcess.make('sleep', ['60'])

    expect(leadsOwnProcessGroup(sleep, 'darwin')).toBe(true)
    expect(leadsOwnProcessGroup(ChildProcess.make('a', { detached: true }), 'linux')).toBe(true)
    expect(leadsOwnProcessGroup(ChildProcess.make('a', { detached: false }), 'linux')).toBe(false)
    expect(leadsOwnProcessGroup(sleep, 'win32')).toBe(false)
  })
})
