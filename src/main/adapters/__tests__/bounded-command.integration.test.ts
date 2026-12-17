import * as ChildProcess from 'effect/process/ChildProcess'
import { describe, expect, it } from 'vitest'
import { runPlatformEffect } from '../../platform/platform-services'
import { CHILD_SCRIPT } from '../../test-support/script-fixtures'
import { type CommandBounds, runBoundedCommand } from '../bounded-command'

const LIMIT = { limit: 1_000, past: 'stop' } as const
const BOUNDS: CommandBounds = { timeoutMs: 10_000, stdout: LIMIT, stderr: LIMIT }

function script(file: string, ...args: string[]) {
  return ChildProcess.make(process.execPath, [file, ...args], { stdin: 'ignore' })
}

describe('runBoundedCommand', () => {
  it('collects what the command printed and how it exited', async () => {
    const printed = await runPlatformEffect(
      runBoundedCommand(script(CHILD_SCRIPT.print, 'out', '3'), BOUNDS),
    )
    expect(printed).toMatchObject({ stdout: 'out', stderr: '', end: { _tag: 'Exited', code: 3 } })

    const failed = await runPlatformEffect(
      runBoundedCommand(script(CHILD_SCRIPT.fail, 'err'), BOUNDS),
    )
    expect(failed).toMatchObject({ stdout: '', stderr: 'err', end: { _tag: 'Exited', code: 1 } })
  })

  it('stops a command at its time bound, keeping what it printed so far', async () => {
    const started = Date.now()
    const result = await runPlatformEffect(
      runBoundedCommand(script(CHILD_SCRIPT.stayAlive, 'started'), { ...BOUNDS, timeoutMs: 1_000 }),
    )

    expect(result.end).toEqual({ _tag: 'TimedOut' })
    expect(result.stdout.trim()).toBe('started')
    expect(Date.now() - started).toBeLessThan(8_000)
  })

  it('stops a command that prints past a `stop` bound, and keeps the tail of a `tail` one', async () => {
    const stopped = await runPlatformEffect(
      runBoundedCommand(script(CHILD_SCRIPT.print, 'x'.repeat(5_000)), {
        ...BOUNDS,
        stdout: { limit: 100, past: 'stop' },
      }),
    )
    expect(stopped.end).toEqual({ _tag: 'OutputExceeded' })
    expect(stopped.stdout).toHaveLength(100)

    const tailed = await runPlatformEffect(
      runBoundedCommand(script(CHILD_SCRIPT.fail, `${'a'.repeat(5_000)}END`, '0'), {
        ...BOUNDS,
        stderr: { limit: 10, past: 'tail' },
      }),
    )
    expect(tailed.end).toMatchObject({ _tag: 'Exited', code: 0 })
    expect(tailed.stderr).toBe('aaaaaaaEND')
  })

  it('reports a command that could not start as failed instead of failing', async () => {
    const result = await runPlatformEffect(
      runBoundedCommand(ChildProcess.make('openwaggle-no-such-command-for-tests', []), BOUNDS),
    )

    expect(result.end._tag).toBe('Failed')
  })
})
