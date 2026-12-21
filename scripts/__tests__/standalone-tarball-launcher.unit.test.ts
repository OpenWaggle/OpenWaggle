import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { describe, expect, it } from 'vitest'
import { describeExit, hasExited, waitForExit } from '../standalone-tarball-launcher'

describe('standalone tarball smoke child exits', () => {
  it('sees a child that a signal already ended instead of waiting out its deadline', async () => {
    const child = spawn('/bin/sh', ['-c', 'kill -TERM $$'], { stdio: 'ignore' })
    await once(child, 'exit')
    // A signal leaves exitCode null: only signalCode says the child is gone.
    expect(child.exitCode).toBeNull()
    expect(hasExited(child)).toBe(true)

    const started = Date.now()
    const exit = await waitForExit(child, 60_000)
    expect(Date.now() - started).toBeLessThan(1_000)
    expect(exit).toEqual({ exitCode: null, signal: 'SIGTERM' })
    expect(describeExit(exit)).toBe('signal SIGTERM')
  })

  it('waits for a running child and reports its code', async () => {
    const child = spawn('/bin/sh', ['-c', 'sleep 0.05; exit 3'], { stdio: 'ignore' })
    expect(hasExited(child)).toBe(false)
    const exit = await waitForExit(child, 10_000)
    expect(exit).toEqual({ exitCode: 3, signal: null })
    expect(describeExit(exit)).toBe('code 3')
  })

  it('rejects when a child outlives the deadline', async () => {
    const child = spawn('/bin/sh', ['-c', 'sleep 5'], { stdio: 'ignore' })
    try {
      await expect(waitForExit(child, 50)).rejects.toThrow(/did not exit within 50 ms/u)
    } finally {
      child.kill('SIGKILL')
      await once(child, 'exit')
    }
  })
})
