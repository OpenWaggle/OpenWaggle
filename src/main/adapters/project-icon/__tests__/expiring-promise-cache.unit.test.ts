import { describe, expect, it, vi } from 'vitest'
import { makeExpiringPromiseCache } from '../expiring-promise-cache'

describe('makeExpiringPromiseCache', () => {
  it('shares one load per key until it expires', async () => {
    let now = 0
    const cached = makeExpiringPromiseCache<string>({ ttlMs: 10, maxEntries: 4, now: () => now })
    const load = vi.fn(() => Promise.resolve(`load ${String(load.mock.calls.length)}`))

    const [first, second] = await Promise.all([cached('a', load), cached('a', load)])
    now = 9
    const third = await cached('a', load)
    now = 10
    const fourth = await cached('a', load)

    expect([first, second, third, fourth]).toEqual(['load 1', 'load 1', 'load 1', 'load 2'])
  })

  // Regression: the lookup map kept every project path ever asked about (PR #825 review).
  it('holds at most maxEntries keys, dropping the oldest', async () => {
    const cached = makeExpiringPromiseCache<string>({ ttlMs: 1_000, maxEntries: 2, now: () => 0 })
    const load = vi.fn((key: string) => Promise.resolve(key))

    await cached('a', () => load('a'))
    await cached('b', () => load('b'))
    await cached('c', () => load('c'))
    await cached('b', () => load('b'))
    await cached('a', () => load('a'))

    expect(load.mock.calls.map(([key]) => key)).toEqual(['a', 'b', 'c', 'a'])
  })
})
