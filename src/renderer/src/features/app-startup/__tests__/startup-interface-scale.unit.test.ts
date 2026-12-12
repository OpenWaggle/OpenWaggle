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

describe('the startup interface scale', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('style')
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
})
