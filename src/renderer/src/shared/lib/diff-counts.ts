/**
 * The line counts a changed file or a Turn shows, by one rule everywhere, the Changes panel
 * navigator's: a side with no lines is left out ("+1", not "+1 -0"), and a change without added
 * or removed lines (a binary file, a mode, a rename or a submodule) shows none.
 */
export function shownDiffCounts(
  additions: number,
  deletions: number,
  format: (count: number) => string = String,
) {
  return {
    additions: additions > 0 ? `+${format(additions)}` : null,
    deletions: deletions > 0 ? `-${format(deletions)}` : null,
  }
}

/** "+a -d" with a zero side left out; "" for a change without added or removed lines. */
export function diffCountsText(additions: number, deletions: number) {
  const shown = shownDiffCounts(additions, deletions)
  return [shown.additions, shown.deletions].filter((side) => side !== null).join(' ')
}
