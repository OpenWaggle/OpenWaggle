// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'

const role = vi.hoisted(() => ({ popOut: false }))
vi.mock('../window-role', () => ({ isPopOutWindow: () => role.popOut }))

const { mainWindowStorage } = await import('../main-window-storage')

afterEach(() => {
  localStorage.clear()
  role.popOut = false
})

// A store that persists its whole value is written by the main window only.
describe('mainWindowStorage', () => {
  it('is localStorage in the main window', () => {
    mainWindowStorage().setItem('key', 'main')
    expect(localStorage.getItem('key')).toBe('main')
  })

  it('in a Session pop-out, starts from what the main window saved and never writes it', () => {
    localStorage.setItem('key', 'saved by main')
    role.popOut = true
    const storage = mainWindowStorage()

    expect(storage.getItem('key')).toBe('saved by main')
    storage.setItem('key', 'changed in the pop-out')
    expect(storage.getItem('key')).toBe('changed in the pop-out')
    storage.removeItem('other')
    expect(storage.getItem('other')).toBeNull()

    expect(localStorage.getItem('key')).toBe('saved by main')
  })
})
