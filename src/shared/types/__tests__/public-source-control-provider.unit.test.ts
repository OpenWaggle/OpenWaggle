import { describe, expect, it } from 'vitest'
import { publicSourceControlProvider } from '../source-control'

describe('publicSourceControlProvider', () => {
  it.each([
    ['github.com', 'github'],
    ['GitHub.com', 'github'],
    ['  gitlab.com  ', 'gitlab'],
    ['source.tanstack.com', 'tanstack-source'],
    ['acme.ghe.com', 'github'],
  ] as const)('maps known public host %s to %s', (host, expected) => {
    expect(publicSourceControlProvider(host)).toBe(expected)
  })

  // Issue #796: looking up in a plain object literal returned Object.prototype values.
  it.each(['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf'])(
    'returns undefined for Object.prototype property name %s',
    (host) => {
      expect(publicSourceControlProvider(host)).toBeUndefined()
    },
  )

  it.each(['gitlab.example.test', 'ghe.com', '.ghe.com', ''])(
    'returns undefined for unknown host %s',
    (host) => {
      expect(publicSourceControlProvider(host)).toBeUndefined()
    },
  )
})
