/**
 * The path of a section of a `git diff` patch, read as the Working tree, Branch and Turns tabs all
 * need it: Git C-quotes some names, ends some file lines with a tab, and a rename names its new
 * path only in its header. Also the lines a section's hunks add and remove (`countHunkLines`).
 */

/**
 * The prefixes these paths are read under, pinned on every `git diff` whose patch is read: a
 * person's `diff.noprefix` would drop them.
 */
export const GIT_PATCH_PREFIX_OPTIONS = ['--src-prefix=a/', '--dst-prefix=b/'] as const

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
