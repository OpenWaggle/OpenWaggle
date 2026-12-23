import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { holdInterruptions } from '../standalone-update-guard'

const SIGNALS = ['SIGHUP', 'SIGINT', 'SIGTERM'] as const

describe('the update window hold (ADR 0095)', () => {
  it('catches SIGHUP, SIGINT and SIGTERM and output errors until it is released', () => {
    const signals = new EventEmitter()
    const stdout = new EventEmitter()
    const notices: string[] = []
    const hold = holdInterruptions({
      signals,
      outputs: [stdout],
      notice: (signal) => notices.push(signal),
    })

    for (const signal of SIGNALS) expect(signals.listenerCount(signal)).toBe(1)
    signals.emit('SIGHUP', 'SIGHUP')
    signals.emit('SIGTERM', 'SIGTERM')
    // Without a listener an `error` event throws, as a write to a closed terminal would crash.
    expect(() => stdout.emit('error', new Error('EIO'))).not.toThrow()
    expect(notices).toEqual(['SIGHUP', 'SIGTERM'])

    hold.release()
    hold.release()

    for (const signal of SIGNALS) expect(signals.listenerCount(signal)).toBe(0)
    expect(stdout.listenerCount('error')).toBe(0)
  })

  it('keeps holding when telling the user fails because the terminal is gone', () => {
    const signals = new EventEmitter()
    holdInterruptions({
      signals,
      outputs: [],
      notice: () => {
        throw new Error('EIO')
      },
    })

    expect(() => signals.emit('SIGHUP', 'SIGHUP')).not.toThrow()
  })
})
