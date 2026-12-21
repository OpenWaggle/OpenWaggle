/**
 * Records the process group of each shell the agent's tools start, for as long as the tool call
 * runs, so the next Session Host can kill what a Host that died mid-call left
 * (`tool-process-group-reaper.ts`). Pi starts the shell itself and hands out no process id, so the
 * call runs inside an async context and the first child process created in it is its shell
 * (`child-process-spawns.ts`); on POSIX Pi makes that shell the leader of its own group.
 *
 * The Host's other children that lead a group of their own are recorded the same way for as long
 * as they live: each command the platform spawner starts detached (`process-group-spawns.ts`) and
 * each stdio MCP server (`pi-mcp-upstream.ts`).
 *
 * Only the Host that owns the profile records, from when it starts (`startRecording`). Windows has
 * no process groups and records nothing: there libuv's job object ends the shell with the Host,
 * though not what the shell started.
 */
import { createLogger } from '../../logger'
import { runPlatformEffect } from '../../platform/platform-services'
import {
  observeProcessGroupSpawns,
  type ProcessGroupSpawnObserver,
} from '../../platform/process-group-spawns'
import { describeError } from '../../utils/describe-error'
import { type AsyncContext, makeAsyncContext } from '../platform/async-context'
import { watchChildProcessSpawns } from '../platform/child-process-spawns'
import {
  removeToolProcessGroupRecord,
  type ToolProcessGroupRecord,
  writeToolProcessGroupRecord,
} from './tool-process-group-records'

const logger = createLogger('session-host/tool-process-groups')

interface ToolCallScope {
  /** Whether the call's shell has been seen: later children are not group leaders Pi made. */
  claimed: boolean
  /** Ends the shell's record once it has been started. */
  endRecord: (() => Promise<void>) | undefined
}

export interface ToolProcessGroupRecordStore {
  readonly write: (record: ToolProcessGroupRecord) => Promise<string>
  readonly remove: (file: string) => Promise<void>
}

export interface ToolProcessGroupTrackerInput {
  readonly store: ToolProcessGroupRecordStore
  readonly watchSpawns: typeof watchChildProcessSpawns
  readonly now: () => number
  readonly hostPid: number
}

export interface ToolProcessGroupTracker {
  /** Runs one tool call, recording the group of the shell it starts until the call settles. */
  readonly track: <T>(call: () => Promise<T>) => Promise<T>
  /** Records the group `pgid` leads until the answered function ends the record; never fails. */
  readonly recordGroup: ProcessGroupSpawnObserver
  readonly stop: () => void
}

export function createToolProcessGroupTracker(input: ToolProcessGroupTrackerInput) {
  const calls: AsyncContext<ToolCallScope> = makeAsyncContext()

  function recordGroup(pgid: number) {
    const written: Promise<string | undefined> = input.store
      .write({ pgid, recordedAt: input.now(), hostPid: input.hostPid })
      .catch((error: unknown) => {
        logger.warn('Could not record a tool process group', {
          pgid,
          error: describeError(error),
        })
        return undefined
      })
    return async () => {
      const file = await written
      if (file === undefined) return
      await input.store.remove(file).catch((error: unknown) => {
        logger.warn('Could not remove a tool process group record', {
          file,
          error: describeError(error),
        })
      })
    }
  }

  const stopWatching = input.watchSpawns(() => {
    const scope = calls.get()
    if (!scope || scope.claimed) return undefined
    scope.claimed = true
    return (pid) => {
      scope.endRecord = recordGroup(pid)
    }
  })

  const tracker: ToolProcessGroupTracker = {
    track: async (call) => {
      const scope: ToolCallScope = { claimed: false, endRecord: undefined }
      try {
        return await calls.run(scope, call)
      } finally {
        await scope.endRecord?.()
      }
    },
    recordGroup,
    stop: stopWatching,
  }
  return tracker
}

let active: { readonly tracker: ToolProcessGroupTracker; readonly stop: () => void } | undefined

/**
 * Starts recording, in `directory`, the groups of the agent's shells and of the detached commands
 * the platform spawner starts, once, for the Host that owns the profile. Nothing on Windows.
 */
export function startRecordingToolProcessGroups(directory: string, platform: NodeJS.Platform) {
  if (platform === 'win32' || active) return
  const tracker = createToolProcessGroupTracker({
    store: {
      write: (record) => runPlatformEffect(writeToolProcessGroupRecord(directory, record)),
      remove: (file) => runPlatformEffect(removeToolProcessGroupRecord(file)),
    },
    watchSpawns: watchChildProcessSpawns,
    now: Date.now,
    hostPid: process.pid,
  })
  const stopObserving = observeProcessGroupSpawns(tracker.recordGroup)
  active = {
    tracker,
    stop: () => {
      stopObserving()
      tracker.stop()
    },
  }
}

/** Runs one tool call, its shell's group recorded while it runs once recording has started. */
export function trackToolProcessGroup<T>(call: () => Promise<T>) {
  return active ? active.tracker.track(call) : call()
}

/**
 * Records the group `pgid` leads, such as a stdio MCP server's, until the answered function ends
 * the record; records nothing before recording has started.
 */
export function recordHostProcessGroup(pgid: number) {
  return active ? active.tracker.recordGroup(pgid) : async () => undefined
}

/** For tests: stops recording. */
export function stopRecordingToolProcessGroups() {
  active?.stop()
  active = undefined
}
