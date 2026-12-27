import { describe, expect, it } from 'vitest'
import { splitShortcutSuffix } from '../shortcut-display'

describe('splitShortcutSuffix', () => {
  it.each([
    ['Open session terminal (⌘J)', 'Open session terminal', ['⌘', 'J']],
    ['Changes (⌘⌥⇧D)', 'Changes', ['⌘', '⌥', '⇧', 'D']],
    ['Open session terminal (Ctrl + Shift + J)', 'Open session terminal', ['Ctrl', 'Shift', 'J']],
    ['Zoom in (Ctrl + +)', 'Zoom in', ['Ctrl', '+']],
  ])('takes the keys off %s', (text, name, keys) => {
    expect(splitShortcutSuffix(text)).toEqual({ name, keys })
  })

  it.each(['diego (Diego García)', 'Close terminal tab (Delete)', 'Files (Unassigned)', 'Files'])(
    'leaves %s whole',
    (text) => {
      expect(splitShortcutSuffix(text)).toEqual({ name: text, keys: [] })
    },
  )
})
