import os from 'node:os'
import { describe, expect, it } from 'vitest'
import { osRelease } from '../platform-info'

describe('platform adapter: operating system release', () => {
  it('names the release the system reports', () => {
    expect(osRelease()).toBe(os.release())
    expect(osRelease()).not.toBe('')
  })
})
