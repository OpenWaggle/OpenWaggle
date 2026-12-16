import { describe, expect, it, vi } from 'vitest'
import {
  describeQaSelfStop,
  isQaLauncherOrphaned,
  qaLifetimeMinutes,
  type QaSelfStopReason,
  watchQaLauncher,
} from '../electron-qa-self-stop'

const PARENT_PID = 4242
const MS_PER_MINUTE = 60_000

/** A clock the test moves, with the one check the watch registered. */
function manualClock() {
  const state = { now: 0, check: () => {}, cleared: false }
  return {
    clock: {
      now: () => state.now,
      every: (_milliseconds: number, check: () => void) => {
        state.check = check
        return () => {
          state.cleared = true
        }
      },
    },
    /** Moves time forward, then runs the check as the interval would. */
    advance: (milliseconds: number) => {
      state.now += milliseconds
      if (!state.cleared) state.check()
    },
  }
}

function watch(input: {
  readonly lifetimeMinutes: number | null
  readonly parent?: { pid: number; alive: boolean }
}) {
  const parent = input.parent ?? { pid: PARENT_PID, alive: true }
  const onStop = vi.fn<(reason: QaSelfStopReason) => void>()
  const { clock, advance } = manualClock()
  const stopWatching = watchQaLauncher({
    lifetimeMinutes: input.lifetimeMinutes,
    parentPid: PARENT_PID,
    currentParentPid: () => parent.pid,
    isProcessAlive: () => parent.alive,
    onStop,
    clock,
  })
  return { advance, onStop, parent, stopWatching }
}

describe('Electron QA launcher self-stop', () => {
  it.each([
    {
      name: 'an agent shell gets the default limit',
      value: undefined,
      attended: false,
      expected: 30,
    },
    { name: 'a terminal gets no limit', value: undefined, attended: true, expected: null },
    { name: 'an empty value is unset', value: '', attended: false, expected: 30 },
    { name: 'a longer limit is honoured', value: '90', attended: false, expected: 90 },
    { name: 'a limit applies in a terminal too', value: '5', attended: true, expected: 5 },
    { name: 'zero turns the limit off', value: '0', attended: false, expected: null },
  ])('$name', ({ value, attended, expected }) => {
    const environment = value === undefined ? {} : { OPENWAGGLE_QA_MAX_MINUTES: value }

    expect(qaLifetimeMinutes(environment, attended)).toBe(expected)
  })

  it.each(['soon', '-5', 'Infinity'])(
    'refuses %s as a limit instead of running without one',
    (value) => {
      expect(() => qaLifetimeMinutes({ OPENWAGGLE_QA_MAX_MINUTES: value }, false)).toThrow(
        'OPENWAGGLE_QA_MAX_MINUTES must be a number of minutes',
      )
    },
  )

  it.each([
    {
      name: 'its starter is alive and still its parent',
      parent: PARENT_PID,
      alive: true,
      expected: false,
    },
    // POSIX hands an orphan to another parent; the starter's PID may already be reused and alive.
    { name: 'it has another parent', parent: 1, alive: true, expected: true },
    // Windows keeps the dead starter's PID as the parent.
    { name: 'its starter is dead', parent: PARENT_PID, alive: false, expected: true },
  ])('is orphaned only when not ($name)', ({ parent, alive, expected }) => {
    expect(
      isQaLauncherOrphaned({
        starterPid: PARENT_PID,
        currentParentPid: parent,
        isProcessAlive: () => alive,
      }),
    ).toBe(expected)
  })

  it('stops when its lifetime is over, and not before', () => {
    const { advance, onStop } = watch({ lifetimeMinutes: 30 })

    advance(30 * MS_PER_MINUTE - 1)
    expect(onStop).not.toHaveBeenCalled()

    advance(1)
    expect(onStop).toHaveBeenCalledExactlyOnceWith({ kind: 'lifetime', minutes: 30 })
  })

  it('runs on without a lifetime while its starter lives', () => {
    const { advance, onStop } = watch({ lifetimeMinutes: null })

    advance(24 * 60 * MS_PER_MINUTE)

    expect(onStop).not.toHaveBeenCalled()
  })

  it.each([
    // POSIX reparents an orphan, so its parent PID changes while the old PID may be reused.
    { name: 'it was reparented', parent: { pid: 1, alive: true } },
    // Windows keeps the dead parent's PID.
    { name: 'its starter exited', parent: { pid: PARENT_PID, alive: false } },
  ])('stops when $name', ({ parent }) => {
    const { advance, onStop } = watch({ lifetimeMinutes: null, parent })

    advance(1_000)

    expect(onStop).toHaveBeenCalledExactlyOnceWith({ kind: 'orphaned', parentPid: PARENT_PID })
  })

  it('asks for the stop once, however long the shutdown takes', () => {
    const { advance, onStop } = watch({ lifetimeMinutes: 1 })

    advance(MS_PER_MINUTE)
    advance(MS_PER_MINUTE)

    expect(onStop).toHaveBeenCalledOnce()
  })

  it('stops watching when the launcher ends first', () => {
    const { advance, onStop, parent, stopWatching } = watch({ lifetimeMinutes: 1 })

    stopWatching()
    parent.alive = false
    advance(MS_PER_MINUTE)

    expect(onStop).not.toHaveBeenCalled()
  })

  it.each([
    {
      reason: { kind: 'lifetime', minutes: 30 },
      expected: 'reached its 30 minute limit (OPENWAGGLE_QA_MAX_MINUTES)',
    },
    {
      reason: { kind: 'orphaned', parentPid: 77 },
      expected: 'the process that started it (PID 77) is gone',
    },
  ] satisfies { reason: QaSelfStopReason; expected: string }[])(
    'says why it stopped: $expected',
    ({ reason, expected }) => {
      expect(describeQaSelfStop(reason)).toBe(expected)
    },
  )
})
