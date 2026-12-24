// @vitest-environment jsdom

import {
  DEFAULT_APPEARANCE_PREFERENCES,
  INTERFACE_SCALE_MAX,
} from '@shared/types/appearance-preferences'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { APPEARANCE_PREFERENCES_CACHE_KEY } from '@/shared/lib/appearance-preferences-cache-key'
import { setRuntimeAppearancePreferences } from '@/shared/lib/appearance-preferences-runtime'

/** Runs the startup script as the page does, once, after the cache is in place. */
async function runStartupScript() {
  document.documentElement.removeAttribute('style')
  vi.resetModules()
  await import('../startup-interface-scale')
  return document.documentElement.style.fontSize
}

function withInterfaceScale(interfaceScale: number) {
  return {
    ...DEFAULT_APPEARANCE_PREFERENCES,
    typography: { ...DEFAULT_APPEARANCE_PREFERENCES.typography, interfaceScale },
  }
}

/** The operating system's color scheme, as the window's media queries report it. */
function systemIsDark(dark: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: dark && query.includes('dark') }))
}

describe('the startup interface scale', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('style')
    document.documentElement.removeAttribute('data-theme')
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('applies the scale the renderer cached, before the renderer runs', async () => {
    setRuntimeAppearancePreferences(withInterfaceScale(115))

    expect(await runStartupScript()).toBe('115%')
  })

  it('leaves the default scale, an empty cache and a damaged cache alone', async () => {
    setRuntimeAppearancePreferences(DEFAULT_APPEARANCE_PREFERENCES)
    expect(await runStartupScript()).toBe('')

    localStorage.clear()
    expect(await runStartupScript()).toBe('')

    localStorage.setItem(APPEARANCE_PREFERENCES_CACHE_KEY, '{not json')
    expect(await runStartupScript()).toBe('')
  })

  it('ignores a scale outside the bounds Settings accept', async () => {
    localStorage.setItem(
      APPEARANCE_PREFERENCES_CACHE_KEY,
      JSON.stringify(withInterfaceScale(INTERFACE_SCALE_MAX + 1)),
    )

    expect(await runStartupScript()).toBe('')
  })

  // Spec "Startup frame": the pop-out's frame has no sidebar column.
  it('marks a Session pop-out page for its frame, and no other page', async () => {
    window.history.replaceState(null, '', '/?window=pop-out#/sessions/s1')
    await runStartupScript()
    expect(document.documentElement.dataset.window).toBe('pop-out')

    delete document.documentElement.dataset.window
    window.history.replaceState(null, '', '/#/sessions/s1')
    await runStartupScript()
    expect(document.documentElement.dataset.window).toBeUndefined()
  })

  // ADR 0105: the first frame is already in the chosen Appearance.
  it.each([
    ['a cached Light, with the system dark', { appearance: 'light' }, true, 'light'],
    ['a cached Dark, with the system light', { appearance: 'dark' }, false, 'dark'],
    ['a cached System, with the system light', { appearance: 'system' }, false, 'light'],
    ['an older cache, from before the choice', { appearance: undefined }, false, 'dark'],
  ] as const)('opens in %s', async (_case, choice, dark, shown) => {
    systemIsDark(dark)
    localStorage.setItem(
      APPEARANCE_PREFERENCES_CACHE_KEY,
      JSON.stringify({ ...DEFAULT_APPEARANCE_PREFERENCES, ...choice }),
    )

    await runStartupScript()

    expect(document.documentElement.dataset.theme).toBe(shown)
  })

  it.each([
    [
      'a cache that is not JSON',
      () => localStorage.setItem(APPEARANCE_PREFERENCES_CACHE_KEY, '{x'),
    ],
    [
      'a cache that is not an object',
      () => localStorage.setItem(APPEARANCE_PREFERENCES_CACHE_KEY, '42'),
    ],
    [
      'storage that cannot be read',
      () =>
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
          throw new Error('The storage is unavailable.')
        }),
    ],
  ])('follows the system with %s, as with no cache', async (_case, damage) => {
    systemIsDark(false)
    damage()

    await runStartupScript()

    expect(document.documentElement.dataset.theme).toBe('light')
  })

  it.each([true, false])(
    'follows the system with no cache, a new install (dark %s)',
    async (dark) => {
      systemIsDark(dark)

      await runStartupScript()

      expect(document.documentElement.dataset.theme).toBe(dark ? 'dark' : 'light')
    },
  )
})
