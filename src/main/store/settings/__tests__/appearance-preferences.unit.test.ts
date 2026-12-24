import {
  CODE_FONT_SIZE_MAX,
  DEFAULT_APPEARANCE_PREFERENCES,
  INTERFACE_SCALE_MIN,
} from '@shared/types/appearance-preferences'
import { describe, expect, it } from 'vitest'
import { resolveAppearancePreferences } from '../appearance-preferences-sanitizer'

describe('appearance preference sanitization', () => {
  it('merges missing fields with standards-friendly defaults', () => {
    expect(
      resolveAppearancePreferences({
        typography: { codeFontFamily: 'JetBrains Mono, monospace' },
        motion: 'reduced',
      }),
    ).toEqual({
      appearance: 'system',
      motion: 'reduced',
      terminalPalette: DEFAULT_APPEARANCE_PREFERENCES.terminalPalette,
      typography: {
        ...DEFAULT_APPEARANCE_PREFERENCES.typography,
        codeFontFamily: 'JetBrains Mono, monospace',
      },
    })
  })

  it('bounds numeric settings and rejects control-only font names', () => {
    const resolved = resolveAppearancePreferences({
      typography: {
        interfaceFontFamily: '\u0000\u0007',
        interfaceScale: 20,
        codeFontSize: 200,
      },
      motion: 'surprise',
      appearance: 'sepia',
    })

    expect(resolved.typography.interfaceFontFamily).toBe(
      DEFAULT_APPEARANCE_PREFERENCES.typography.interfaceFontFamily,
    )
    expect(resolved.typography.interfaceScale).toBe(INTERFACE_SCALE_MIN)
    expect(resolved.typography.codeFontSize).toBe(CODE_FONT_SIZE_MAX)
    expect(resolved.typography.codeLineHeight).toBe(CODE_FONT_SIZE_MAX + 2)
    expect(resolved.motion).toBe('system')
    expect(resolved.appearance).toBe('system')
  })

  it('normalizes valid terminal colors and resets invalid roles to the theme', () => {
    const resolved = resolveAppearancePreferences({
      terminalPalette: {
        background: ' #AbC ',
        foreground: '#AABBCCDD',
        cursor: 'rgb(1, 2, 3)',
        selection: null,
        scrollbar: '#12345',
      },
    })

    expect(resolved.terminalPalette).toEqual({
      background: '#aabbcc',
      foreground: '#aabbccdd',
      cursor: null,
      selection: null,
      scrollbar: null,
    })
  })
})
