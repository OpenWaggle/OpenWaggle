import { describe, expect, it } from 'vitest'
import { jsonObjectOverrides, mergeJsonObjects } from '../openwaggle-pi-settings-json-merge'

describe('jsonObjectOverrides', () => {
  it('leaves out values the base already holds, whatever the key order of their objects', () => {
    const base = { theme: 'dark', retry: { enabled: true, maxRetries: 3 }, packages: ['a', 'b'] }
    const next = { packages: ['a', 'b'], retry: { maxRetries: 3, enabled: true }, theme: 'dark' }

    expect(jsonObjectOverrides(base, next)).toEqual({})
  })

  it('keeps a list whose order or length changed whole, and only the changed keys of an object', () => {
    const base = { packages: ['a', 'b'], retry: { enabled: true, maxRetries: 3 }, steps: [1] }
    const next = { packages: ['b', 'a'], retry: { enabled: true, maxRetries: 5 }, steps: [1, 2] }

    expect(jsonObjectOverrides(base, next)).toEqual({
      packages: ['b', 'a'],
      retry: { maxRetries: 5 },
      steps: [1, 2],
    })
  })

  it('tells an object from a list, null and a missing key', () => {
    const base = { a: { 0: 'x' }, b: null, c: [{ d: 1 }] }
    const next = { a: ['x'], b: {}, c: [{ d: 1, e: 2 }], f: false }

    const overrides = jsonObjectOverrides(base, next)

    expect(overrides).toEqual({ a: ['x'], b: {}, c: [{ d: 1, e: 2 }], f: false })
    expect(mergeJsonObjects(base, overrides)).toEqual(next)
  })

  it('empties a list the next settings dropped', () => {
    expect(jsonObjectOverrides({ packages: ['a'], theme: 'dark' }, { theme: 'dark' })).toEqual({
      packages: [],
    })
  })
})
