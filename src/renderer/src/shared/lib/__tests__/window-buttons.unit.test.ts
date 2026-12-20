import { afterEach, describe, expect, it, vi } from 'vitest'
import { windowButtonsInset } from '../window-buttons'

function onPlatform(userAgent: string) {
  vi.stubGlobal('navigator', { userAgent })
}

describe('windowButtonsInset', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('keeps room for the macOS window buttons, and gives it back in fullscreen', () => {
    onPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')
    expect(windowButtonsInset(false)).toBe(true)
    expect(windowButtonsInset(true)).toBe(false)
  })

  it('keeps none where the window draws its own title bar', () => {
    onPlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')
    expect(windowButtonsInset(false)).toBe(false)
    onPlatform('Mozilla/5.0 (X11; Linux x86_64)')
    expect(windowButtonsInset(false)).toBe(false)
  })
})
