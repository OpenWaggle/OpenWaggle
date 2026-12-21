/**
 * The line counts a changed file, a Turn, or the header shows, by one rule everywhere:
 * whenever any line changed, both sides are shown ("+1 -0", "+0 -2"); a change without added or
 * removed lines (a binary file, a mode, a pure rename or a submodule) shows none.
 */
export function shownDiffCounts(
  additions: number,
  deletions: number,
  format: (count: number) => string = String,
) {
  if (additions === 0 && deletions === 0) {
    return { additions: null, deletions: null }
  }
  return {
    additions: `+${format(additions)}`,
    deletions: `-${format(deletions)}`,
  }
}

/** "+a -d" when either side is non-zero; "" for a change without added or removed lines. */
export function diffCountsText(additions: number, deletions: number) {
  const shown = shownDiffCounts(additions, deletions)
  return [shown.additions, shown.deletions].filter((side) => side !== null).join(' ')
}
