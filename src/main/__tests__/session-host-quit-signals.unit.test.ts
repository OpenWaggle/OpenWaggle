import { describe, expect, it, vi } from 'vitest'
import { createSessionHostQuitSignals } from '../session-host-quit-signals'

describe("a Node Host's quit signals", () => {
  it('stops a Host that registers its quit handler after the signal came', () => {
    const signals = createSessionHostQuitSignals()
    const onQuit = vi.fn()

    signals.quit()
    signals.onQuitSignal(onQuit)

    expect(onQuit).toHaveBeenCalledOnce()
  })

  it('runs each registered handler on a signal, and none it removed', () => {
    const signals = createSessionHostQuitSignals()
    const kept = vi.fn()
    const removed = vi.fn()
    signals.onQuitSignal(kept)
    const remove = signals.onQuitSignal(removed)

    remove()
    signals.quit()

    expect(kept).toHaveBeenCalledOnce()
    expect(removed).not.toHaveBeenCalled()
  })

  it('runs nothing before a signal', () => {
    const signals = createSessionHostQuitSignals()
    const onQuit = vi.fn()

    signals.onQuitSignal(onQuit)

    expect(onQuit).not.toHaveBeenCalled()
  })
})
