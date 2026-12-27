import type { ShortcutBinding } from '@shared/types/shortcuts'

export function usesAppleShortcuts() {
  return /Mac|iPhone|iPad|iPod/i.test(navigator.userAgent)
}

export function formatShortcutBinding(binding: ShortcutBinding | null) {
  if (!binding) return 'Unassigned'
  const apple = usesAppleShortcuts()
  const parts = [
    binding.mod ? (apple ? '⌘' : 'Ctrl') : '',
    binding.ctrl ? 'Ctrl' : '',
    binding.alt ? (apple ? '⌥' : 'Alt') : '',
    binding.shift ? (apple ? '⇧' : 'Shift') : '',
    binding.meta ? (apple ? '⌘' : 'Meta') : '',
    binding.key,
  ].filter(Boolean)
  return apple ? parts.join('') : parts.join(' + ')
}

/** Platform-resolved equivalent for the ARIA `aria-keyshortcuts` attribute. */
export function formatAriaShortcutBinding(binding: ShortcutBinding | null) {
  if (!binding) return undefined
  const apple = usesAppleShortcuts()
  const modifiers = new Set<string>()
  if (binding.mod) modifiers.add(apple ? 'Meta' : 'Control')
  if (binding.ctrl) modifiers.add('Control')
  if (binding.alt) modifiers.add('Alt')
  if (binding.shift) modifiers.add('Shift')
  if (binding.meta) modifiers.add('Meta')
  const key = binding.key === ' ' ? 'Space' : binding.key === '+' ? 'Plus' : binding.key
  return [...modifiers, key].join('+')
}

/** `Open session terminal (⌘J)` or `(Ctrl + J)`: a name with the shortcut written after it. */
const SHORTCUT_SUFFIX = /^(.*\S)\s*\(([^()]+)\)$/s
const MODIFIER = /^(⌘|⌥|⇧|Ctrl|Alt|Shift|Meta)(?: \+ )?/

/**
 * Splits the shortcut `formatShortcutBinding` wrote at the end of a control's name into its keys,
 * so a tooltip can draw them as keys. A parenthesis with no modifier in it is part of the name.
 */
export function splitShortcutSuffix(text: string) {
  const [, name, suffix] = SHORTCUT_SUFFIX.exec(text) ?? []
  if (name === undefined || suffix === undefined) return { name: text, keys: [] }
  const keys: string[] = []
  let rest = suffix
  let modifier = MODIFIER.exec(rest)
  while (modifier !== null) {
    const [written, key] = modifier
    if (key !== undefined) keys.push(key)
    rest = rest.slice(written.length)
    modifier = MODIFIER.exec(rest)
  }
  if (keys.length === 0 || rest === '' || /\s/.test(rest)) return { name: text, keys: [] }
  return { name, keys: [...keys, rest] }
}
