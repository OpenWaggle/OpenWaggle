import { describe, expect, it } from 'vitest'
import { electronIsMocked } from '../host-shell-bindings'

describe('the Host shell test bindings', () => {
  it('reads the desktop shell only in a file that mocks electron', async () => {
    expect(await electronIsMocked()).toBe(false)
    expect(await electronIsMocked(async () => ({ electronApiPresent: () => true }))).toBe(true)
  })

  it('counts a mock that refuses to load as a mock', async () => {
    expect(
      await electronIsMocked(() => Promise.reject(new Error('This file never loads Electron.'))),
    ).toBe(true)
  })
})
