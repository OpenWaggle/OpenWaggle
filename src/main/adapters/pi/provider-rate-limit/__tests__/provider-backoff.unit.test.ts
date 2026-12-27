import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createProviderBackoffs,
  type ProviderBackoffWait,
  providerConnectionKey,
} from '../provider-backoff'

const ANTHROPIC = providerConnectionKey({
  provider: 'anthropic',
  baseUrl: 'https://api.anthropic.com',
})
const OPENAI = providerConnectionKey({ provider: 'openai', baseUrl: 'https://api.openai.com/v1' })

beforeEach(() => {
  vi.useFakeTimers({ now: 0 })
})
afterEach(() => {
  vi.useRealTimers()
})

function waits() {
  const shown: ProviderBackoffWait[] = []
  return { shown, onWait: (wait: ProviderBackoffWait) => shown.push(wait) }
}

describe('provider backoffs (#511)', () => {
  it('keeps the later of two waits on one connection and forgets it once it is over', () => {
    const backoffs = createProviderBackoffs()
    backoffs.note(ANTHROPIC, 20_000, 'Anthropic')
    backoffs.note(ANTHROPIC, 5000, 'Anthropic')
    expect(backoffs.remaining(ANTHROPIC)).toEqual({
      remainingMs: 20_000,
      providerName: 'Anthropic',
    })
    backoffs.note(ANTHROPIC, 30_000, 'Anthropic')
    expect(backoffs.remaining(ANTHROPIC)?.remainingMs).toBe(30_000)
    expect(backoffs.remaining(OPENAI)).toBeUndefined()
    vi.advanceTimersByTime(30_000)
    expect(backoffs.remaining(ANTHROPIC)).toBeUndefined()
  })

  it('holds a request on the connection until the wait is over, and shows it', async () => {
    const backoffs = createProviderBackoffs()
    backoffs.note(ANTHROPIC, 23_000, 'Anthropic')
    const { shown, onWait } = waits()
    let done = false
    const waiting = backoffs.wait(ANTHROPIC, { signal: undefined, onWait }).then((wasShown) => {
      done = true
      return wasShown
    })
    await vi.advanceTimersByTimeAsync(22_999)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await expect(waiting).resolves.toBe(true)
    expect(shown).toEqual([{ remainingMs: 23_000, providerName: 'Anthropic' }])
  })

  it('waits again, and says so, when another Run extends the wait', async () => {
    const backoffs = createProviderBackoffs()
    backoffs.note(ANTHROPIC, 10_000, 'Anthropic')
    const { shown, onWait } = waits()
    const waiting = backoffs.wait(ANTHROPIC, { signal: undefined, onWait })
    await vi.advanceTimersByTimeAsync(4000)
    backoffs.note(ANTHROPIC, 15_000, 'Anthropic')
    await vi.advanceTimersByTimeAsync(6000)
    expect(shown.map((wait) => wait.remainingMs)).toEqual([10_000, 9000])
    await vi.advanceTimersByTimeAsync(9000)
    await expect(waiting).resolves.toBe(true)
  })

  it('ends soon after the computer wakes when the wait passed while it slept', async () => {
    const backoffs = createProviderBackoffs()
    backoffs.note(ANTHROPIC, 15 * 60_000, 'Anthropic')
    const { shown, onWait } = waits()
    let done = false
    const waiting = backoffs.wait(ANTHROPIC, { signal: undefined, onWait }).then(() => {
      done = true
    })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(done).toBe(false)
    // Asleep for an hour: the clock moves on and the timer does not.
    vi.setSystemTime(61 * 60_000)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(done).toBe(true)
    await waiting
    expect(shown).toHaveLength(1)
  })

  it('does not hold a request to another provider', async () => {
    const backoffs = createProviderBackoffs()
    backoffs.note(ANTHROPIC, 60_000, 'Anthropic')
    const { shown, onWait } = waits()
    await expect(backoffs.wait(OPENAI, { signal: undefined, onWait })).resolves.toBe(false)
    expect(shown).toEqual([])
  })

  it('ends the wait when the Run is stopped', async () => {
    const backoffs = createProviderBackoffs()
    backoffs.note(ANTHROPIC, 60_000, 'Anthropic')
    const stop = new AbortController()
    const waiting = backoffs.wait(ANTHROPIC, { signal: stop.signal, onWait: () => {} })
    await vi.advanceTimersByTimeAsync(1000)
    stop.abort()
    await expect(waiting).resolves.toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('waits out a wait under a second without showing it', async () => {
    const backoffs = createProviderBackoffs()
    backoffs.note(ANTHROPIC, 400, 'Anthropic')
    const { shown, onWait } = waits()
    const waiting = backoffs.wait(ANTHROPIC, { signal: undefined, onWait })
    await vi.advanceTimersByTimeAsync(400)
    await expect(waiting).resolves.toBe(false)
    expect(shown).toEqual([])
  })
})
