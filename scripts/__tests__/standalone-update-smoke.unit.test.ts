import { describe, expect, it } from 'vitest'
import { nextVersion } from '../standalone-update-smoke'

describe('standalone-update-smoke later versions', () => {
  it.each([
    ['1.0.0-beta.57', '1.0.0-beta.58'],
    ['1.0.0-rc.1', '1.0.0-rc.2'],
    ['1.2.3', '1.2.4'],
  ])('serves %s as %s, which openwaggle update takes as newer', (built, next) => {
    expect(nextVersion(built)).toBe(next)
  })

  it('refuses a version it cannot order', () => {
    expect(() => nextVersion('nightly')).toThrow('Cannot derive a later version')
  })
})
