import { expect } from 'vitest'
import { definePortContract } from './port-contract'
import type { DesktopWindow } from '../../desktop-windows'
import type { WindowAppearanceShape } from '../../window-appearance'

export interface WindowAppearanceContractHarness {
  readonly subject: WindowAppearanceShape
  /** A window the app opened, initially hidden. */
  readonly openWindow: () => DesktopWindow
  /** The operating system switches to dark or light, as the person can at any time. */
  readonly systemIsDark: (dark: boolean) => void
  /** The colour the window shows where its page has not painted. */
  readonly backgroundOf: (window: DesktopWindow) => string
}

export const windowAppearanceContract = definePortContract<WindowAppearanceContractHarness>(
  'WindowAppearance',
  {
    'draws Light and Dark whatever the operating system does': async ({
      subject,
      systemIsDark,
    }) => {
      systemIsDark(true)
      subject.setChoice('light')
      expect(subject.drawsDark()).toBe(false)
      systemIsDark(false)
      subject.setChoice('dark')
      expect(subject.drawsDark()).toBe(true)
    },

    'follows the operating system under System, also when it changes': async ({
      subject,
      systemIsDark,
    }) => {
      systemIsDark(false)
      subject.setChoice('system')
      expect(subject.drawsDark()).toBe(false)
      systemIsDark(true)
      expect(subject.drawsDark()).toBe(true)
    },

    'tells listeners of each change until they stop listening': async ({
      subject,
      systemIsDark,
    }) => {
      subject.setChoice('system')
      let changes = 0
      const stop = subject.onChanged(() => {
        changes += 1
      })
      systemIsDark(true)
      subject.setChoice('light')
      stop()
      systemIsDark(false)
      subject.setChoice('dark')
      expect(changes).toBe(2)
    },

    "sets a window's background colour": async ({ subject, openWindow, backgroundOf }) => {
      const window = openWindow()
      subject.setBackgroundColor(window, '#ffffff')
      expect(backgroundOf(window)).toBe('#ffffff')
    },
  },
)
