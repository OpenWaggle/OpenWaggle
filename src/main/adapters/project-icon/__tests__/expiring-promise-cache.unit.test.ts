import { describe, expect, it, vi } from 'vitest'
import { makeExpiringPromiseCache } from '../expiring-promise-cache'

describe('makeExpiringPromiseCache', () => {
  it('shares one load per key until it expires', async () => {
    let now = 0
    const cache = makeExpiringPromiseCache<string>({ ttlMs: 10, maxEntries: 4, now: () => now })
    const load = vi.fn(() => Promise.resolve(`load ${String(load.mock.calls.length)}`))

    const [first, second] = await Promise.all([cache.get('a', load), cache.get('a', load)])
    now = 9
    const third = await cache.get('a', load)
    now = 10
    const fourth = await cache.get('a', load)

    expect([first, second, third, fourth]).toEqual(['load 1', 'load 1', 'load 1', 'load 2'])
  })

  // Regression: the lookup map kept every project path ever asked about (PR #825 review).
  it('holds at most maxEntries keys, dropping the least recently asked', async () => {
    const cache = makeExpiringPromiseCache<string>({ ttlMs: 1_000, maxEntries: 2, now: () => 0 })
    const load = vi.fn((key: string) => Promise.resolve(key))
    const ask = (key: string) => cache.get(key, () => load(key))

    await ask('a')
    await ask('b')
    await ask('a')
    await ask('c')
    await ask('a')
    await ask('b')

    expect(load.mock.calls.map(([key]) => key)).toEqual(['a', 'b', 'c', 'b'])
  })

  it('answers has, set and delete for one key', () => {
    let now = 0
    const cache = makeExpiringPromiseCache<true>({ ttlMs: 10, maxEntries: 2, now: () => now })

    cache.set('a', true)
    expect(cache.has('a')).toBe(true)
    cache.delete('a')
    expect(cache.has('a')).toBe(false)
    cache.set('b', true)
    now = 10
    expect(cache.has('b')).toBe(false)
  })
})
