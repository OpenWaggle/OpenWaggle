import { describe, expect, it } from 'vitest'
import { reservedShortcutLabel } from '../extension-panel-shortcuts'

/* The Pull requests & Issues tab chords are reserved, as a recorder stores them on a US layout. */

describe('the tab chords of Pull requests & Issues', () => {
  it.each([
    [{ key: '[', mod: true, shift: true }, 'Previous tab of Pull requests & Issues'],
    [{ key: ']', mod: true, shift: true }, 'Next tab of Pull requests & Issues'],
    [{ key: '{', mod: true, shift: true }, 'Previous tab of Pull requests & Issues'],
    [{ key: '}', mod: true, shift: true }, 'Next tab of Pull requests & Issues'],
  ] as const)('are reserved for %j', (binding, label) => {
    expect(reservedShortcutLabel(binding)).toBe(label)
  })

  it('leaves the same keys without Shift free', () => {
    expect(reservedShortcutLabel({ key: '[', mod: true })).toBeNull()
  })
})
