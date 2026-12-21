import { describe, expect, it } from 'vitest'
import type { ToolProcessGroupRecord } from '../tool-process-group-records'
import { createToolProcessGroupTracker } from '../tool-process-group-tracker'

const NOW = Date.parse('2026-12-19T19:30:00.000Z')

/** A child process table that announces spawns the way Node's diagnostics channel does. */
function fakeSpawns() {
  let onCreate: (() => ((pid: number) => void) | undefined) | undefined
  let stopped = false
  return {
    watch: (listener: () => ((pid: number) => void) | undefined) => {
      onCreate = listener
      return () => {
        stopped = true
      }
    },
    /** A child created now, in the caller's async context; it starts on the next tick. */
    spawn: (pid: number) => {
      const receivePid = onCreate?.()
      return new Promise<void>((resolve) => {
        setTimeout(() => {
          receivePid?.(pid)
          resolve()
        }, 0)
      })
    },
    stopped: () => stopped,
  }
}

function fakeStore() {
  const files = new Map<string, ToolProcessGroupRecord>()
  return {
    files,
    store: {
      write: async (record: ToolProcessGroupRecord) => {
        const file = `${String(record.pgid)}.json`
        files.set(file, record)
        return file
      },
      remove: async (file: string) => {
        files.delete(file)
      },
    },
  }
}

describe("recording the process group of each tool call's shell", () => {
  it("records the call's shell while the call runs and removes it once the call ends", async () => {
    const spawns = fakeSpawns()
    const { files, store } = fakeStore()
    const tracker = createToolProcessGroupTracker({
      store,
      watchSpawns: spawns.watch,
      now: () => NOW,
      hostPid: 77,
    })
    let duringCall: ToolProcessGroupRecord[] = []

    const result = await tracker.track(async () => {
      await Promise.resolve() // Pi checks the working folder before it spawns
      await spawns.spawn(4242)
      await spawns.spawn(4300) // a later child of the same call leads no group Pi made
      duringCall = [...files.values()]
      return 'exit 0'
    })

    expect(result).toBe('exit 0')
    expect(duringCall).toEqual([{ pgid: 4242, recordedAt: NOW, hostPid: 77 }])
    expect(files.size).toBe(0)
  })

  it('removes the record of a call that fails, and records nothing outside a call', async () => {
    const spawns = fakeSpawns()
    const { files, store } = fakeStore()
    const tracker = createToolProcessGroupTracker({
      store,
      watchSpawns: spawns.watch,
      now: () => NOW,
      hostPid: 77,
    })

    await spawns.spawn(1000) // git, MCP or anything else the Host starts
    const failed = tracker.track(async () => {
      await spawns.spawn(4242)
      throw new Error('aborted')
    })

    await expect(failed).rejects.toThrow('aborted')
    expect(files.size).toBe(0)
    tracker.stop()
    expect(spawns.stopped()).toBe(true)
  })

  it('keeps concurrent calls apart', async () => {
    const spawns = fakeSpawns()
    const { files, store } = fakeStore()
    const tracker = createToolProcessGroupTracker({
      store,
      watchSpawns: spawns.watch,
      now: () => NOW,
      hostPid: 77,
    })
    let releaseFirst: () => void = () => undefined
    const firstHeld = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })

    const first = tracker.track(async () => {
      await spawns.spawn(4242)
      await firstHeld
    })
    await tracker.track(async () => {
      await spawns.spawn(5353)
    })

    expect([...files.values()].map((record) => record.pgid)).toEqual([4242])
    releaseFirst()
    await first
    expect(files.size).toBe(0)
  })

  it('records a long-lived group until its record is ended, and survives a failed write', async () => {
    const spawns = fakeSpawns()
    const { files, store } = fakeStore()
    const tracker = createToolProcessGroupTracker({
      store,
      watchSpawns: spawns.watch,
      now: () => NOW,
      hostPid: 77,
    })

    const endRecord = tracker.recordGroup(6060)
    await Promise.resolve()
    expect([...files.values()]).toEqual([{ pgid: 6060, recordedAt: NOW, hostPid: 77 }])
    await endRecord()
    expect(files.size).toBe(0)

    const failing = createToolProcessGroupTracker({
      store: { ...store, write: () => Promise.reject(new Error('disk full')) },
      watchSpawns: spawns.watch,
      now: () => NOW,
      hostPid: 77,
    })
    await expect(failing.recordGroup(6061)()).resolves.toBeUndefined()
  })
})
