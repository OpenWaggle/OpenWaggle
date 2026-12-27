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
