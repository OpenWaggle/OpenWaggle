/**
 * Records the process group of each shell the agent's tools start, for as long as the tool call
 * runs, so the next Session Host can kill what a Host that died mid-call left
 * (`tool-process-group-reaper.ts`). Pi starts the shell itself and hands out no process id, so the
 * call runs inside an async context and the first child process created in it is its shell
 * (`child-process-spawns.ts`); on POSIX Pi makes that shell the leader of its own group.
 *
 * Only the Host that owns the profile records, from when it starts (`startRecording`). Windows has
 * no process groups and records nothing: there libuv's job object ends the shell with the Host,
 * though not what the shell started.
 */
import { createLogger } from '../../logger'
import { runPlatformEffect } from '../../platform/platform-services'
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
  /** The record's file once written; undefined when none was. */
  record: Promise<string | undefined> | undefined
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
    return written
  }

  const stopWatching = input.watchSpawns(() => {
    const scope = calls.get()
    if (!scope || scope.claimed) return undefined
    scope.claimed = true
    return (pid) => {
      scope.record = recordGroup(pid)
    }
  })

  async function removeRecord(scope: ToolCallScope) {
    const file = await scope.record
    if (file === undefined) return
    await input.store.remove(file).catch((error: unknown) => {
      logger.warn('Could not remove a tool process group record', {
        file,
        error: describeError(error),
      })
    })
  }

  const tracker: ToolProcessGroupTracker = {
    track: async (call) => {
      const scope: ToolCallScope = { claimed: false, record: undefined }
      try {
        return await calls.run(scope, call)
      } finally {
        await removeRecord(scope)
      }
    },
    stop: stopWatching,
  }
  return tracker
}

let active: ToolProcessGroupTracker | undefined

/**
 * Starts recording the groups of the agent's shells in `directory`, once, for the Host that owns
 * the profile. Nothing on Windows.
 */
export function startRecordingToolProcessGroups(directory: string, platform: NodeJS.Platform) {
  if (platform === 'win32' || active) return
  active = createToolProcessGroupTracker({
    store: {
      write: (record) => runPlatformEffect(writeToolProcessGroupRecord(directory, record)),
      remove: (file) => runPlatformEffect(removeToolProcessGroupRecord(file)),
    },
    watchSpawns: watchChildProcessSpawns,
    now: Date.now,
    hostPid: process.pid,
  })
}

/** Runs one tool call, its shell's group recorded while it runs once recording has started. */
export function trackToolProcessGroup<T>(call: () => Promise<T>) {
  return active ? active.track(call) : call()
}

/** For tests: stops recording. */
export function stopRecordingToolProcessGroups() {
  active?.stop()
  active = undefined
}
