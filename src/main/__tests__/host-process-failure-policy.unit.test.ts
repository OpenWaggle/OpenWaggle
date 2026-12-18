import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { installHostProcessFailurePolicy } from '../host-process-failure-policy'

/** A process's failure events, on an emitter that, like Node, exits when nothing listens. */
function failureEvents() {
  const emitter = new EventEmitter()
  const exit = vi.fn()
  const raise = (event: 'uncaughtException' | 'unhandledRejection', cause: unknown) => {
    if (emitter.listenerCount(event) === 0) exit(1)
    else emitter.emit(event, cause)
  }
  return {
    events: {
      onUncaughtException: (listener: (error: unknown) => void) =>
        void emitter.on('uncaughtException', listener),
      onUnhandledRejection: (listener: (reason: unknown) => void) =>
        void emitter.on('unhandledRejection', listener),
    },
    raise,
    exit,
  }
}

describe("a Node Host's uncaught failures (ADR 0090)", () => {
  it('logs an uncaught exception and an unhandled rejection and keeps running', () => {
    const { events, raise, exit } = failureEvents()
    const log = vi.fn()
    installHostProcessFailurePolicy(events, log)
    const thrown = new Error('thrown')
    const rejected = new Error('rejected')

    raise('uncaughtException', thrown)
    raise('unhandledRejection', rejected)

    expect(exit).not.toHaveBeenCalled()
    expect(log.mock.calls).toEqual([
      ['Uncaught exception; the Host keeps running', thrown],
      ['Unhandled promise rejection; the Host keeps running', rejected],
    ])
  })

  it('is what keeps the process running: without it Node exits', () => {
    const { raise, exit } = failureEvents()

    raise('unhandledRejection', new Error('rejected'))

    expect(exit).toHaveBeenCalledWith(1)
  })
})
