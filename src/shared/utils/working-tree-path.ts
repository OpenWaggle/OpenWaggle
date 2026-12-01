/**
 * Whether two paths name the same working tree: equal once separators and trailing slashes are
 * normalised, or one nested inside the other (a project opened at a subfolder of its checkout).
 * Main's Git status cache and the renderer's diff memory match a `git:working-tree-changed`
 * broadcast with it.
 */
export function isSameWorkingTree(a: string, b: string) {
  const left = normalizeTreePath(a)
  const right = normalizeTreePath(b)
  if (left === right) return true
  return left.startsWith(`${right}/`) || right.startsWith(`${left}/`)
}

function normalizeTreePath(value: string) {
  return value.replace(/\\/g, '/').replace(/\/+$/, '')
}
