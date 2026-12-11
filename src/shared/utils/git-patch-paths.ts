/**
 * The path of a section of a `git diff` patch, read as the Working tree, Branch and Turns tabs all
 * need it: Git C-quotes some names, ends some file lines with a tab, and a rename names its new
 * path only in its header. Also the lines a section's hunks add and remove (`countHunkLines`), and
 * a stored patch as Git writes it plain (`plainPatchText`).
 */

/**
 * The prefixes these paths are read under, pinned on every `git diff` whose patch is read: a
 * person's `diff.noprefix` would drop them.
 */
export const GIT_PATCH_PREFIX_OPTIONS = ['--src-prefix=a/', '--dst-prefix=b/'] as const

/**
 * The options every `git diff` whose patch these readers take passes (the Working tree, the Branch
 * diff and a Turn's patch), so a person's configuration cannot change the patch's form: a patch,
 * no color codes, Git's a/ and b/, a moved submodule as a section (`diff.submodule=log` wrote a log
 * with no `diff --git` line), every path from the repository root (`diff.relative` wrote only a
 * subfolder project's own), and no external diff.
 */
export const PINNED_DIFF_OPTIONS = [
  '--patch',
  '--no-color',
  ...GIT_PATCH_PREFIX_OPTIONS,
  '--submodule=short',
  '--no-relative',
  '--no-ext-diff',
] as const

const OCTAL_RADIX = 8
/** `a/<path> b/<path>`: a header's two sides, of equal length when they name one path. */
const HEADER_HALVES = 2
const OCTAL_DIGITS = 3
/** The byte each of Git's C escapes stands for. */
const C_ESCAPES: Readonly<Record<string, number>> = {
  a: 7,
  b: 8,
  t: 9,
  n: 10,
  v: 11,
  f: 12,
  r: 13,
  '"': 34,
  '\\': 92,
}

/** Git's C quoting of a path with special characters: `"b/a\nb"`, octal escapes for raw bytes. */
export function unquoteGitPath(quoted: string) {
  const bytes: number[] = []
  const encoder = new TextEncoder()
  for (let index = 0; index < quoted.length; index += 1) {
    const character = quoted.charAt(index)
    if (character !== '\\') {
      bytes.push(...encoder.encode(character))
      continue
    }
    const next = quoted.charAt(index + 1)
    const octal = quoted.slice(index + 1, index + 1 + OCTAL_DIGITS)
    if (/^[0-7]{3}$/u.test(octal)) {
      bytes.push(Number.parseInt(octal, OCTAL_RADIX))
      index += OCTAL_DIGITS
      continue
    }
    bytes.push(C_ESCAPES[next] ?? next.charCodeAt(0))
    index += 1
  }
  return new TextDecoder().decode(new Uint8Array(bytes))
}

/** A path as Git writes it in a header line: C-quoted when it has special characters. */
function headerPathText(text: string) {
  return text.startsWith('"') && text.endsWith('"') ? unquoteGitPath(text.slice(1, -1)) : text
}

/** The new path a `rename to` or `copy to` header line names, or null for another line. */
export function renamedPathOf(line: string) {
  const prefix = ['rename to ', 'copy to '].find((candidate) => line.startsWith(candidate))
  return prefix === undefined ? null : headerPathText(line.slice(prefix.length))
}

/**
 * The path a `--- a/` or `+++ b/` line names, or null (`/dev/null`, another line). Git ends one
 * with a tab when the name has a space; a name that really ends in a tab is C-quoted.
 */
function fileLinePath(line: string, marker: '--- ' | '+++ ') {
  if (!line.startsWith(marker)) return null
  const side = marker === '--- ' ? 'a/' : 'b/'
  const text = headerPathText(line.slice(marker.length).replace(/\t$/u, ''))
  return text.startsWith(side) ? text.slice(side.length) : null
}

/**
 * The path of a `diff --git` header's rest, `a/<path> b/<path>`. Ambiguous when the path holds
 * " b/", but both sides name one path unless a rename or copy line says otherwise, quoted alike,
 * so the second half of the rest is `b/<path>`: the Working tree's rule (`diffHeaderPath`).
 */
function headerSidesPath(rest: string) {
  const side = headerPathText(rest.slice(Math.ceil(rest.length / HEADER_HALVES)))
  return side.startsWith('b/') ? side.slice('b/'.length) : null
}

/**
 * The path of a header written without prefixes (`diff.noprefix`, which builds before the pinned
 * prefixes stored in a Turn's patch): `<path> <path>`, its two halves the same text. Null for any
 * other header.
 *
 * The rule, so no prefixed section reads otherwise: a header names one path twice unless a rename
 * or copy line follows, and a prefixed header's halves never match (`a/` against `b/`), so
 * matching halves mean no prefixes. The one header both forms can write is `a/<x> b/<x>`:
 * prefixed it is <x>; bare it is a rename or copy of a/<x> to b/<x>, whose `rename to` or
 * `copy to` line, which Git never prefixes, names the path first. A file under a folder named a/
 * or b/ is so read whole when bare (`b/inb.txt b/inb.txt`) and without the prefix when prefixed.
 */
function barePath(rest: string) {
  const middle = Math.floor(rest.length / HEADER_HALVES)
  if (rest.length % HEADER_HALVES === 0 || rest.charAt(middle) !== ' ') return null
  const first = rest.slice(0, middle)
  return first === rest.slice(middle + 1) ? headerPathText(first) : null
}

/** Whether a section's header, after `diff --git `, was written without prefixes (`barePath`). */
export function isBareHeader(rest: string) {
  return barePath(rest) !== null
}

/**
 * A section's path, `lines` its lines after `diff --git `: the new path a rename or copy names,
 * else, without prefixes, its header's (`barePath`); else its file lines' (`+++` unless
 * `/dev/null`), else its header's second half.
 */
export function sectionPath(lines: readonly string[]) {
  const bare = barePath(lines[0] ?? '')
  let added: string | null = null
  let removed: string | null = null
  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    if (line.startsWith('@@')) break
    const renamed = renamedPathOf(line)
    if (renamed !== null) return renamed
    added ??= fileLinePath(line, '+++ ')
    removed ??= fileLinePath(line, '--- ')
  }
  return bare ?? added ?? removed ?? headerSidesPath(lines[0] ?? '')
}

/** A hunk's header: the old side's line count after `-` and the new side's after `+`, 1 if left out. */
const HUNK_HEADER = /^@@ -\d+(?:,(?<old>\d+))? \+\d+(?:,(?<new>\d+))? @@/u

/**
 * The lines a section's hunks add and remove, `lines` its lines. A hunk holds as many lines as its
 * header counts, each a context line (` `, or empty under `diff.suppressBlankEmpty`), an added or a
 * removed one, and a missing-newline marker (`\`) after any of them; so no line of content is read
 * as a header, as `-- a/x` was once Git wrote it `--- a/x`.
 */
export function countHunkLines(lines: readonly string[]) {
  let additions = 0
  let deletions = 0
  let oldLeft = 0
  let newLeft = 0
  for (const line of lines) {
    if (oldLeft <= 0 && newLeft <= 0) {
      const counts = HUNK_HEADER.exec(line)?.groups
      if (counts === undefined) continue
      oldLeft = Number(counts.old ?? 1)
      newLeft = Number(counts.new ?? 1)
      continue
    }
    const sign = line.charAt(0)
    if (sign === '\\') continue
    if (sign === '+') additions += 1
    else oldLeft -= 1
    if (sign === '-') deletions += 1
    else newLeft -= 1
  }
  return { additions, deletions }
}

/** ESC, which starts each of Git's color codes, `ESC[<numbers>m`. */
const ESCAPE_CODE = 0x1b
const COLOR_START = `${String.fromCharCode(ESCAPE_CODE)}[`
const COLOR_CODE_REST = /^[0-9;]*m/u

/**
 * A Turn stored under color.diff=always, before the Turn command passed --no-color, as Git writes
 * it plain: its color codes removed, which gives that patch byte for byte. Only a patch with a line
 * that starts with a color code is read so, as every line of a plain patch starts as Git writes it;
 * a code a file's own content holds is then lost too.
 */
function withoutColor(patch: string) {
  if (!patch.startsWith(COLOR_START) && !patch.includes(`\n${COLOR_START}`)) return patch
  const [first = '', ...rest] = patch.split(COLOR_START)
  const kept = rest.map((part) =>
    COLOR_CODE_REST.test(part) ? part.replace(COLOR_CODE_REST, '') : `${COLOR_START}${part}`,
  )
  return first + kept.join('')
}

/**
 * A patch with Git's LF line ends. One whose first line ends CRLF was written with CRLF ends and is
 * read with LF ones: Git ends a header line at LF, and quotes a name that ends in a CR. Any other
 * CR is the content's own, a CRLF file's, and stays, as in the Branch and Working tree tabs.
 */
function withLineFeedEnds(patch: string) {
  return /^[^\n]*\r\n/u.test(patch) ? patch.replace(/\r\n/gu, '\n') : patch
}

/**
 * The patch without the LFs around it, and nothing else: a trailing space, tab, CR, U+2028 or U+2029
 * belongs to the last line, which is a pure rename's `rename to` line and so ends a name.
 */
function withoutOuterLineFeeds(patch: string) {
  return patch.replace(/^\n+|\n+$/gu, '')
}

/**
 * A stored patch as these readers take it: as Git writes it plain (`withoutColor`), with LF line
 * ends (`withLineFeedEnds`), without the LFs around it (`withoutOuterLineFeeds`).
 */
export function plainPatchText(patch: string) {
  return withoutOuterLineFeeds(withLineFeedEnds(withoutColor(patch)))
}

/*
 * A submodule's change (its entry, a gitlink, moving to another commit, or its checkout holding
 * edits) as a section of a patch shows it. Git writes it as "-Subproject commit <old>" and
 * "+Subproject commit <new>", which are no lines of a file, so it has no line counts anywhere a
 * file's lines are counted.
 */

/** The mode Git gives a submodule's entry (a gitlink). */
const GITLINK_MODE = '160000'

/**
 * A header line that gives a mode: an index line both sides' (when they share it), the others
 * one side's. Lines start and end only at LF, as Git ends them: a name may hold a CR, U+2028 or
 * U+2029.
 */
const MODE_LINE =
  /(?<=^|\n)(?:index [0-9a-f]+\.\.[0-9a-f]+|new file mode|deleted file mode|old mode|new mode) (\d+)(?=\n|$)/gu

/** A line Git writes for a submodule: its commit, "-dirty" when its checkout holds edits. */
const SUBPROJECT_LINE = /^[-+]Subproject commit [0-9a-f]{40,64}(?:-dirty)?$/u

/** A header's `index <old>..<new>` line, at the start of a line as Git ends lines. */
const INDEX_LINE = /(?<=^|\n)index [0-9a-f]+\.\.[0-9a-f]+/u

/** Where a section's first hunk starts. */
const HUNK_START = /(?<=^|\n)@@/u

/**
 * Whether a section, with or without its `diff --git ` line, is a submodule's change: its index or
 * mode lines give the gitlink mode to every side it has, or, for a submodule whose commit stayed and whose checkout
 * holds edits (Git writes no index line then), every line its hunks hold is a "Subproject commit"
 * line. A file whose lines read like that has an index line, with its own mode.
 */
export function isGitlinkSection(section: string) {
  const hunk = HUNK_START.exec(section)
  const header = hunk === null ? section : section.slice(0, hunk.index)
  // A type change between a submodule and a file has a side of each: it is the file's change.
  const modes = [...header.matchAll(MODE_LINE)].map((line) => line[1])
  if (modes.length > 0) return modes.every((mode) => mode === GITLINK_MODE)
  // A file has an index line, which gives its mode; only a dirty-only submodule has none.
  if (INDEX_LINE.test(section) || hunk === null) return false
  const lines = section
    .slice(hunk.index)
    .split('\n')
    .filter((line) => line !== '' && !line.startsWith('@@'))
  return lines.length > 0 && lines.every((line) => SUBPROJECT_LINE.test(line))
}

/** A rename's or a copy's raw record names two paths, its source and its destination. */
const RENAME_PATHS = 2
/** A raw record's fields: two modes, two object ids, then the status. */

/**
 * Reads the raw record of a `--raw -z` diff at `index` (`:<modes> <ids> <status>`, then its path,
 * or two for a rename or a copy): its path, which of its sides are a submodule's, and where the
 * next record starts.
 */
export function readRawNumstatRecord(records: readonly string[], index: number) {
  const record = records[index] ?? ''
  const [from, to, , , status = ''] = record.slice(1).split(' ')
  const paths = status.startsWith('R') || status.startsWith('C') ? RENAME_PATHS : 1
  return {
    path: records[index + paths] ?? '',
    gitlinkSides: { old: from === GITLINK_MODE, new: to === GITLINK_MODE },
    next: index + 1 + paths,
  }
}

/**
 * A numstat's counts without the one "Subproject commit" line Git counts for each side that is a
 * submodule's: none for a moved or added submodule, the file's own for a type change.
 */
export function withoutGitlinkLines(
  stats: { readonly additions: number; readonly deletions: number },
  gitlinkSides: { readonly old: boolean; readonly new: boolean },
) {
  return {
    additions: gitlinkSides.new ? Math.max(0, stats.additions - 1) : stats.additions,
    deletions: gitlinkSides.old ? Math.max(0, stats.deletions - 1) : stats.deletions,
  }
}
