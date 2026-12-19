/**
 * The child processes this process starts through the platform spawner that lead a process group
 * of their own, handed to an observer while their spawn's scope is open. Effect's Node spawner
 * starts every POSIX command `detached` unless it says `detached: false`, so the command leads its
 * own group and a parent killed with SIGKILL takes none of it along; the Session Host that owns
 * the profile records each such group so the next Host can kill what it left
 * (`adapters/tool-process-groups/`).
 */
import * as Effect from 'effect/Effect'
import type * as ChildProcess from 'effect/process/ChildProcess'
import { type ChildProcessSpawner, make as makeSpawner } from 'effect/process/ChildProcessSpawner'

/** Called with a group leader's id once it has started; answers the end of its record. */
export type ProcessGroupSpawnObserver = (pid: number) => () => Promise<void>

let observer: ProcessGroupSpawnObserver | undefined

/** Hands each group leader the spawner starts to `next`; returns the end of the watch. */
export function observeProcessGroupSpawns(next: ProcessGroupSpawnObserver) {
  observer = next
  return () => {
    if (observer === next) observer = undefined
  }
}

/**
 * Whether the spawner starts `command` as the leader of its own process group: on POSIX, unless it
 * says `detached: false`, as Effect's Node spawner decides (`buildSpawnOptions`, `ownsProcessGroup`).
 * A piped command starts several processes and is not followed.
 */
export function leadsOwnProcessGroup(command: ChildProcess.Command, platform: NodeJS.Platform) {
  return (
    platform !== 'win32' && command._tag === 'StandardCommand' && command.options.detached !== false
  )
}

/**
 * `spawner`, with each group leader it starts handed to the observer, if one watches. The record
 * ends after the spawn's scope has closed, once Effect has stopped the group, or right away when
 * the spawn fails.
 */
export function spawnerObservingProcessGroups(
  spawner: ChildProcessSpawner['Service'],
  platform: NodeJS.Platform,
) {
  return makeSpawner((command) => {
    const observe = observer
    if (observe === undefined || !leadsOwnProcessGroup(command, platform)) {
      return spawner.spawn(command)
    }
    return Effect.gen(function* () {
      const record: { end?: () => Promise<void> } = {}
      // Added before the spawn, so it runs after the spawn's own release has stopped the group.
      yield* Effect.addFinalizer(() =>
        record.end === undefined ? Effect.void : Effect.promise(record.end),
      )
      const handle = yield* spawner.spawn(command)
      record.end = observe(handle.pid)
      return handle
    })
  })
}
