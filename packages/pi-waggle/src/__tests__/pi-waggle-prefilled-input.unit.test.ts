import type { ExtensionCommandContext, Theme, ThemeColor } from '@earendil-works/pi-coding-agent'
import {
  type Component,
  getKeybindings,
  Input,
  type Keybinding,
  KeybindingsManager,
  setKeybindings,
  type TUI,
  TUI_KEYBINDINGS,
  visibleWidth,
} from '@earendil-works/pi-tui'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { promptPrefilledText } from '../default-prefilled-input.js'

type CustomFactory<T> = (
  tui: TUI,
  theme: Theme,
  keybindings: KeybindingsManager,
  done: (result: T) => void,
) => Component | Promise<Component>

function stripAnsi(value: string) {
  const escapeCharacter = String.fromCharCode(27)
  return value.replace(new RegExp(`${escapeCharacter}\\[[0-9;]*m`, 'g'), '')
}

describe('promptPrefilledText', () => {
  it('prefills the editable input with the existing value', async () => {
    const renderedLines: string[] = []
    const custom = vi.fn(async <T>(factory: CustomFactory<T>) => {
      let result: T | undefined
      const component = await factory(
        fromPartial<TUI>({}),
        fromPartial<Theme>({ fg: (_color: ThemeColor, text: string) => text }),
        fromPartial<KeybindingsManager>({
          matches: (data: string, keybinding: Keybinding) =>
            keybinding === 'tui.select.confirm' && data === '\r',
          getKeys: () => [],
        }),
        (value) => {
          result = value
        },
      )

      renderedLines.push(...component.render(80))
      component.handleInput?.('\r')
      return result ?? fromAny<T, string | null>(null)
    })
    const ctx = fromPartial<ExtensionCommandContext>({
      hasUI: true,
      ui: { custom },
    })

    const result = await promptPrefilledText({
      ctx,
      title: 'Edit preset name',
      currentValue: 'Existing preset name',
    })

    expect(stripAnsi(renderedLines.join('\n'))).toContain('Existing preset name')
    expect(result).toBe('Existing preset name')
  })

  it('keeps the cursor after the existing value, so typing appends to it', async () => {
    // Themed text carries ANSI colours, as Pi's system theme renders it.
    const themed = fromPartial<Theme>({
      fg: (_color: ThemeColor, text: string) => `\u001b[38;5;81m${text}\u001b[39m`,
    })
    const renderedLines: string[] = []
    const custom = vi.fn(async <T>(factory: CustomFactory<T>) => {
      let result: T | undefined
      const component = await factory(
        fromPartial<TUI>({}),
        themed,
        new KeybindingsManager(TUI_KEYBINDINGS),
        (value) => {
          result = value
        },
      )
      component.handleInput?.('X')
      renderedLines.push(...component.render(24))
      component.handleInput?.('\r')
      return result ?? fromAny<T, string | null>(null)
    })
    const ctx = fromPartial<ExtensionCommandContext>({ hasUI: true, ui: { custom } })

    const result = await promptPrefilledText({
      ctx,
      title: 'Agent label for Advocate',
      currentValue: 'Advocate',
    })

    expect(result).toBe('AdvocateX')
    for (const line of renderedLines) expect(visibleWidth(line)).toBeLessThanOrEqual(24)
  })

  async function promptWithKeys(
    currentValue: string,
    keys: readonly string[],
    keybindings = new KeybindingsManager(TUI_KEYBINDINGS),
  ) {
    const custom = vi.fn(async <T>(factory: CustomFactory<T>) => {
      let result: T | undefined
      const component = await factory(
        fromPartial<TUI>({}),
        fromPartial<Theme>({ fg: (_color: ThemeColor, text: string) => text }),
        keybindings,
        (value) => {
          result = value
        },
      )
      for (const key of keys) component.handleInput?.(key)
      component.handleInput?.('\r')
      return result ?? fromAny<T, string | null>(null)
    })
    const ctx = fromPartial<ExtensionCommandContext>({ hasUI: true, ui: { custom } })
    return promptPrefilledText({ ctx, title: 'Edit', currentValue })
  }

  it("undoes the prefill as one step, as Pi's own prefilled dialogs do", async () => {
    // ctrl+- is Pi's undo key. An emptied field keeps the existing value on Enter.
    await expect(promptWithKeys('Existing preset name', ['\u001f'])).resolves.toBe(
      'Existing preset name',
    )
    await expect(promptWithKeys('Existing preset name', ['\u001f', 'X'])).resolves.toBe('X')
  })

  it('keeps tabs in the existing value', async () => {
    await expect(promptWithKeys('Advocate\tlabel', ['X'])).resolves.toBe('Advocate\tlabelX')
  })

  it('puts the cursor after the value when the user rebound the End key', async () => {
    // A user who moved "line end" off End: Pi's input reads the same, global keybindings.
    const rebound = new KeybindingsManager(TUI_KEYBINDINGS, {
      'tui.editor.cursorLineEnd': ['alt+e'],
      'tui.editor.cursorLineStart': ['end'],
    })
    const previous = getKeybindings()
    setKeybindings(rebound)
    try {
      await expect(promptWithKeys('Advocate', ['X'], rebound)).resolves.toBe('AdvocateX')
    } finally {
      setKeybindings(previous)
    }
  })

  describe('on Pi 1.1 to 1.7, whose setValue leaves the cursor at the start', () => {
    afterEach(() => {
      vi.restoreAllMocks()
    })

    function withPi17SetValue() {
      vi.spyOn(Input.prototype, 'setValue').mockImplementation(function (this: Input, value) {
        // Pi 1.7.0's setValue, verbatim: no undo step, and the cursor of a new input stays at 0.
        const cursor: unknown = Reflect.get(this, 'cursor')
        Reflect.set(this, 'value', value)
        Reflect.set(this, 'cursor', Math.min(typeof cursor === 'number' ? cursor : 0, value.length))
      })
    }

    it('moves the cursor to the line end, so typing appends to the value', async () => {
      withPi17SetValue()
      await expect(promptWithKeys('Advocate', ['X'])).resolves.toBe('AdvocateX')
      await expect(promptWithKeys('Advocate\tlabel', ['X'])).resolves.toBe('Advocate\tlabelX')
    })

    it('uses the key the user bound to line end', async () => {
      withPi17SetValue()
      const rebound = new KeybindingsManager(TUI_KEYBINDINGS, {
        'tui.editor.cursorLineEnd': ['alt+e'],
        'tui.editor.cursorLineStart': ['end'],
      })
      const previous = getKeybindings()
      setKeybindings(rebound)
      try {
        await expect(promptWithKeys('Advocate', ['X'], rebound)).resolves.toBe('AdvocateX')
      } finally {
        setKeybindings(previous)
      }
    })

    it('puts the cursor after the value when no key moves to the line end', async () => {
      withPi17SetValue()
      const unbound = new KeybindingsManager(TUI_KEYBINDINGS, { 'tui.editor.cursorLineEnd': [] })
      const previous = getKeybindings()
      setKeybindings(unbound)
      try {
        await expect(promptWithKeys('Advocate', ['X'], unbound)).resolves.toBe('AdvocateX')
        // A paste would turn the tab into spaces; the value stays exact.
        await expect(promptWithKeys('Advocate\tlabel', ['X'], unbound)).resolves.toBe(
          'Advocate\tlabelX',
        )
        // Pi 1.7's setValue is no undo step, so undo before typing keeps the existing value.
        await expect(promptWithKeys('Advocate\tlabel', ['\u001f', 'X'], unbound)).resolves.toBe(
          'Advocate\tlabelX',
        )
      } finally {
        setKeybindings(previous)
      }
    })
  })
})
