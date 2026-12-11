/*
 * A submodule's change (its entry, a gitlink, moving to another commit, or its checkout holding
 * edits) as a section of a patch shows it. Git writes it as "-Subproject commit <old>" and
 * "+Subproject commit <new>", which are no lines of a file, so it has no line counts anywhere a
 * file's lines are counted.
 */

/** The mode Git gives a submodule's entry (a gitlink), on its index or mode lines. */
const GITLINK_MODE_LINE =
  /^(?:index [0-9a-f]+\.\.[0-9a-f]+|(?:new|deleted) file mode|old mode|new mode) 160000$/m

/** A line Git writes for a submodule: its commit, "-dirty" when its checkout holds edits. */
const SUBPROJECT_LINE = /^[-+]Subproject commit [0-9a-f]{40,64}(?:-dirty)?$/u

/** Where a section's first hunk starts. */
const HUNK_START = /(?<=^|\n)@@/u

/**
 * Whether a section, with or without its `diff --git ` line, is a submodule's change: an index or
 * mode line gives the gitlink mode, or, for a submodule whose commit stayed and whose checkout
 * holds edits (Git writes no index or mode line then), every line its hunks hold is a
 * "Subproject commit" line.
 */
export function isGitlinkSection(section: string) {
  if (GITLINK_MODE_LINE.test(section)) return true
  const hunk = HUNK_START.exec(section)
  if (hunk === null) return false
  const lines = section
    .slice(hunk.index)
    .split('\n')
    .filter((line) => line !== '' && !line.startsWith('@@'))
  return lines.length > 0 && lines.every((line) => SUBPROJECT_LINE.test(line))
}
