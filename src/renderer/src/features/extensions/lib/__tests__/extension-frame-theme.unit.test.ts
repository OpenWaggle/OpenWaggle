// @vitest-environment jsdom

import { createOpenWaggleExtensionTheme } from '@shared/extension-theme'
import { describe, expect, it } from 'vitest'
import { applyExtensionFrameTheme } from '../extension-frame-theme'

// ADR 0105: an extension frame's canvas, form controls and scrollbars follow the Appearance.
describe('the theme an extension frame takes from its host', () => {
  it.each([
    ['light', 'light'],
    ['high-contrast-light', 'light'],
    ['dark', 'dark'],
    ['high-contrast-dark', 'dark'],
  ] as const)('draws the frame in the %s Appearance with the %s scheme', (appearance, scheme) => {
    const root = document.createElement('html')

    applyExtensionFrameTheme(root, createOpenWaggleExtensionTheme({ colorScheme: appearance }))

    expect(root.style.colorScheme).toBe(scheme)
  })

  it('takes the new Appearance when the host configures the frame again', () => {
    const root = document.createElement('html')
    const light = createOpenWaggleExtensionTheme({ colorScheme: 'light' })

    applyExtensionFrameTheme(root, createOpenWaggleExtensionTheme({ colorScheme: 'dark' }))
    applyExtensionFrameTheme(root, light)

    expect(root.style.colorScheme).toBe('light')
    expect(root.style.getPropertyValue(light.cssVariables.color.text)).toBe(light.tokens.color.text)
  })
})
