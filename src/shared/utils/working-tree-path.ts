/**
 * Whether two paths name the same working tree: equal once separators and trailing slashes are
 * normalised, or one nested inside the other (a project opened at a subfolder of its checkout).
 * Main's Git status cache and the renderer's diff memory match a `git:working-tree-changed`
 * broadcast with it.
 *
 * Purely textual: it resolves no symlinks and folds no case, so `/tmp` and `/private/tmp`, or
 * `/Repo` and `/repo`, are different trees. That holds because main broadcasts the same path
 * string the renderer passed to the Git call that changed the tree.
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
