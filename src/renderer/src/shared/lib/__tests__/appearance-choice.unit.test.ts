// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** The window's `prefers-color-scheme`, which the operating system or the main process changes. */
function colorScheme(dark: boolean) {
  const listeners = new Set<() => void>()
  const query = {
    matches: dark,
    addEventListener: (_type: 'change', listener: () => void) => listeners.add(listener),
  }
  vi.stubGlobal('matchMedia', () => query)
  return {
    change: (nowDark: boolean) => {
      query.matches = nowDark
      for (const listener of listeners) listener()
    },
  }
}

async function loadChoice() {
  vi.resetModules()
  return import('../appearance-choice')
}

function shown() {
  return document.documentElement.getAttribute('data-theme')
}

describe('applyAppearanceChoice', () => {
  beforeEach(() => {
    document.documentElement.removeAttribute('data-theme')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('follows the system under System, with no reload', async () => {
    const system = colorScheme(false)
    const { applyAppearanceChoice } = await loadChoice()

    applyAppearanceChoice('system')
    expect(shown()).toBe('light')

    system.change(true)
    expect(shown()).toBe('dark')
  })

  it('keeps Light and Dark when the system changes', async () => {
    const system = colorScheme(true)
    const { applyAppearanceChoice } = await loadChoice()

    applyAppearanceChoice('light')
    system.change(false)
    system.change(true)
    expect(shown()).toBe('light')

    applyAppearanceChoice('dark')
    system.change(false)
    expect(shown()).toBe('dark')
  })
})
