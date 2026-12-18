import { describe, expect, it } from 'vitest'
import {
  type QuitSignalTarget,
  recordEarlyQuitSignals,
  takeOverEarlyQuitSignals,
} from '../host-early-quit-signals'

/** A process's events, as far as the two sides use them. */
function fakeProcess() {
  const listeners = new Map<string, (() => void)[]>()
  const off = (event: string, listener: () => void) => {
    listeners.set(
      event,
      (listeners.get(event) ?? []).filter((candidate) => candidate !== listener),
    )
  }
  const target: QuitSignalTarget = {
    on: (event, listener) => listeners.set(event, [...(listeners.get(event) ?? []), listener]),
    once: (event, listener) => {
      const once = () => {
        off(event, once)
        listener()
      }
      listeners.set(event, [...(listeners.get(event) ?? []), once])
    },
    off,
    emit: (event) => {
      const current = listeners.get(event) ?? []
      for (const listener of current) listener()
      return current.length > 0
    },
  }
  return { target, count: (event: string) => (listeners.get(event) ?? []).length }
}

// PR #640 QA: a SIGTERM in the Host's first 200 ms ended it with 143, before host-main listened.
describe("a Session Host's quit signals before its own handling listens (ADR 0090)", () => {
  it.each(['SIGTERM', 'SIGINT'])('hands a %s the boot entry heard to the Host', (signal) => {
    const process = fakeProcess()
    recordEarlyQuitSignals(process.target)

    process.target.emit(signal)

    expect(takeOverEarlyQuitSignals(process.target)).toBe(true)
  })

  it('stops listening once the Host takes over, with no signal to hand over', () => {
    const process = fakeProcess()
    recordEarlyQuitSignals(process.target)
    expect(process.count('SIGTERM')).toBe(1)

    expect(takeOverEarlyQuitSignals(process.target)).toBe(false)
    expect(process.count('SIGTERM')).toBe(0)
    expect(process.count('SIGINT')).toBe(0)
    // A signal after the take over is the Host's own handling's, not one to hand over again.
    process.target.emit('SIGTERM')
    expect(takeOverEarlyQuitSignals(process.target)).toBe(false)
  })

  it('hands over nothing when no boot entry listened', () => {
    expect(takeOverEarlyQuitSignals(fakeProcess().target)).toBe(false)
  })
})
