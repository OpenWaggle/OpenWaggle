import type { GitDiffOmission, GitFileDiff } from '@shared/types/git'
import type { TurnDiffFileSummary } from '@shared/types/turn-diff'
import { countHunkLines, isBareHeader, sectionPath } from './git-patch-paths'

/**
 * Where a section starts: "diff --git " at the start of a line. Git ends lines only at LF, and a
 * multiline `^` also starts one after a CR, U+2028 or U+2029, which a name may hold. Each section
 * keeps the LF that ends its last line, as with the multiline pattern.
 */
const SECTION_START = /(?<=^|\n)diff --git /u

/**
 * A patch's sections, each without its `diff --git `. What comes before the first is no section,
 * and is dropped: read as one, a line of it could pass for a header written without prefixes.
 */
export function patchSections(patch: string) {
  return patch.split(SECTION_START).slice(1)
}

/**
 * Parse a unified diff into per-file additions/deletions summaries, one per path, sorted by path.
 * Git prints a file whose type changed as two sections of one path; their counts are summed, as
 * `--numstat` counts the path and the Turns tab lists it once.
 *
 * Self-contained by design: counts +/- hunk lines and ignores the +++/--- file
 * headers, so it needs no git invocation and no diff library.
 */
export function parseTurnDiffFilesFromUnifiedDiff(diff: string) {
  const normalized = withoutOuterLineFeeds(withLineFeedEnds(diff))
  if (normalized.length === 0) return []

  const chunks = patchSections(normalized).filter((chunk) => chunk.trim().length > 0)

  const byPath = new Map<string, TurnDiffFileSummary>()
  const binaryPaths = new Set<string>()
  for (const chunk of chunks) {
    const summary = summarizeChunk(chunk)
    if (!summary) continue
    if (isBinarySection(chunk)) binaryPaths.add(summary.path)
    const known = byPath.get(summary.path)
    byPath.set(
      summary.path,
      known === undefined
        ? summary
        : {
            path: summary.path,
            additions: known.additions + summary.additions,
            deletions: known.deletions + summary.deletions,
          },
    )
  }

  // `--numstat` counts a path with a binary side as binary (`- -`), whatever its text side added.
  const counted = [...byPath.values()].map((summary) =>
    binaryPaths.has(summary.path)
      ? { path: summary.path, additions: 0, deletions: 0, binary: true as const }
      : summary,
  )
  const sorted: TurnDiffFileSummary[] = counted.toSorted((left, right) =>
    left.path.localeCompare(right.path),
  )
  return sorted
}

export function sumInsertions(files: readonly TurnDiffFileSummary[]) {
  return files.reduce((total, file) => total + file.additions, 0)
}

export function sumDeletions(files: readonly TurnDiffFileSummary[]) {
  return files.reduce((total, file) => total + file.deletions, 0)
}

/**
 * Split a unified diff into per-file GitFileDiff entries (path + that file's
 * diff block + counts), so a Turn diff can render in the file-oriented panel.
 */
export function splitUnifiedDiffIntoFileDiffs(diff: string) {
  const normalized = withoutOuterLineFeeds(withLineFeedEnds(diff))
  const files: GitFileDiff[] = []
  if (normalized.length === 0) return files

  const chunks = patchSections(normalized).filter((chunk) => chunk.trim().length > 0)
  for (const chunk of chunks) {
    const summary = summarizeChunk(chunk)
    if (summary) {
      files.push({
        path: summary.path,
        diff: `diff --git ${chunk.replace(/\n+$/, '')}\n`,
        additions: summary.additions,
        deletions: summary.deletions,
        // As the Working tree marks it, so its card says "Binary"; stored Turns need no migration.
        ...(isBinarySection(chunk) ? { omitted: 'binary' as const } : {}),
      })
    }
  }
  // A file whose type changed is two sections of one path; the panel keys cards by path.
  const sorted: GitFileDiff[] = mergeFileDiffsByPath(files).toSorted((left, right) =>
    left.path.localeCompare(right.path),
  )
  return sorted
}

function summarizeChunk(chunk: string) {
  const lines = chunk.split('\n')
  const path = sectionPath(lines)
  if (!path) return null

  return { path, ...countHunkLines(lines) }
}

// At the start of a line, as Git ends lines: only after LF, not after a CR, U+2028 or U+2029.
const HUNK_START = /(?<=^|\n)@@/u
/**
 * The line Git prints for a binary section in place of its lines, with or without `--binary`.
 * Anchored on LF only, as Git ends lines: a multiline `^` and `$` also match at a CR, U+2028 and
 * U+2029, which a line of content or a name may hold.
 */
const BINARY_SECTION = /(?:^|\n)(?:Binary files [^\n]+ differ|GIT binary patch)(?=\n|$)/u

/** Whether Git printed a section as binary: its binary line, before any hunk, in place of lines. */
export function isBinarySection(section: string) {
  return BINARY_SECTION.test(beforeFirstHunk(section))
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

/** One patch after another, each starting on its own line. */
function joinPatches(first: string, second: string) {
  return first === '' || first.endsWith('\n') ? `${first}${second}` : `${first}\n${second}`
}

/** A section's header: all of it for a row without lines, else what comes before its first hunk. */
function headerOf(file: GitFileDiff) {
  return file.omitted === undefined ? beforeFirstHunk(file.diff) : file.diff
}

/** What precedes a section's first hunk: its header, the only part that can say it is binary. */
function beforeFirstHunk(diff: string) {
  const hunk = HUNK_START.exec(diff)
  return hunk === null ? diff : diff.slice(0, hunk.index)
}

/** Git counts a path with a binary side as binary; otherwise the first section's reason stands. */
function mergedOmission(first: GitDiffOmission | undefined, second: GitDiffOmission | undefined) {
  return first === 'binary' || second === 'binary' ? 'binary' : (first ?? second)
}

/**
 * Why a section has no lines: its row's reason, or `binary` for a section Git printed as binary
 * that reaches the merge unmarked (the Branch parser and the Turn split mark theirs when they read
 * them). A binary section is so never taken as an empty file's side of a type change.
 */
function sectionOmission(file: GitFileDiff) {
  return file.omitted ?? (BINARY_SECTION.test(headerOf(file)) ? 'binary' : undefined)
}

/** A whole file's deletion or creation, read from its section of a diff. */
interface WholeFileSide {
  readonly diffLine: string
  readonly mode: string
  readonly objectId: string | undefined
  readonly fileLine: string | undefined
  /** Its `-` or `+` lines, each missing-newline marker after its own line. */
  readonly lines: readonly string[]
  readonly count: number
}

const WHOLE_FILE_MODE = {
  '-': /^deleted file mode (?<mode>\d+)$/u,
  '+': /^new file mode (?<mode>\d+)$/u,
}
const INDEX_LINE = /^index (?<before>[0-9a-f]+)\.\.(?<after>[0-9a-f]+)/u
const FILE_LINE_PREFIX = { '-': '--- ', '+': '+++ ' }

/** The mode, object id and file line a section's header gives the side `sign`. */
function headerFields(header: readonly string[], sign: '-' | '+') {
  let mode: string | undefined
  let objectId: string | undefined
  let fileLine: string | undefined
  for (const line of header) {
    mode = WHOLE_FILE_MODE[sign].exec(line)?.groups?.mode ?? mode
    const ids = INDEX_LINE.exec(line)?.groups
    objectId = (sign === '-' ? ids?.before : ids?.after) ?? objectId
    if (line.startsWith(FILE_LINE_PREFIX[sign])) fileLine = line
  }
  return { mode, objectId, fileLine }
}

/** The section `diff` as the whole file's deletion (`-`) or creation (`+`), or null. */
function wholeFileSide(diff: string, sign: '-' | '+') {
  const lines = (diff.endsWith('\n') ? diff.slice(0, -1) : diff).split('\n')
  const firstHunk = lines.findIndex((line) => line.startsWith('@@'))
  const header = lines.slice(1, firstHunk === -1 ? undefined : firstHunk)
  const body = firstHunk === -1 ? [] : lines.slice(firstHunk + 1)
  // Git prints a whole file as one hunk: a context line, the other side's or a second hunk is not.
  if (body.some((line) => !line.startsWith(sign) && !line.startsWith('\\'))) return null
  const { mode, objectId, fileLine } = headerFields(header, sign)
  if (mode === undefined) return null
  const count = body.filter((line) => line.startsWith(sign)).length
  const side: WholeFileSide = {
    diffLine: lines[0] ?? '',
    mode,
    objectId,
    fileLine,
    lines: body,
    count,
  }
  return side
}

/**
 * The file line of a side Git wrote none for (an empty file's), from the other side's: its marker
 * swapped and, in a prefixed patch, b/ for a/ or a/ for b/. A bare patch's line names the path as
 * it is (`isBareHeader`).
 */
function otherSideFileLine(line: string, sign: '-' | '+', bare: boolean) {
  const [marker, other] = sign === '+' ? ['+++ ', '--- '] : ['--- ', '+++ ']
  if (bare) return line.startsWith(marker) ? `${other}${line.slice(marker.length)}` : line
  return sign === '+'
    ? line.replace(/^\+\+\+ ("?)b\//u, '--- $1a/')
    : line.replace(/^--- ("?)a\//u, '+++ $1b/')
}

/** A hunk header's range for `count` lines from the first. */
function hunkRange(count: number) {
  if (count === 0) return '0,0'
  return count === 1 ? '1' : `1,${String(count)}`
}

/**
 * A type change as one modification, so a card draws both sides (the diff library reads the
 * first file of a patch, and two sections drew only the deletion): both modes, the two object
 * ids, and one hunk with the old side's lines then the new side's, each missing-newline marker
 * kept after its own line. Null unless `first` deletes the whole file and `second` creates it.
 */
function typeChangePatch(first: GitFileDiff, second: GitFileDiff) {
  const before = wholeFileSide(first.diff, '-')
  const after = wholeFileSide(second.diff, '+')
  if (before === null || after === null) return null
  const ids =
    before.objectId === undefined || after.objectId === undefined
      ? []
      : [`index ${before.objectId}..${after.objectId}`]
  const header = [before.diffLine, `old mode ${before.mode}`, `new mode ${after.mode}`, ...ids]
  if (before.count + after.count === 0) return `${header.join('\n')}\n`
  // `concat`, not `push(...lines)`: V8 throws past about 120,000 call arguments, a file's lines.
  const bare = isBareHeader(before.diffLine.slice('diff --git '.length))
  const lines = header.concat(
    [
      before.fileLine ?? otherSideFileLine(after.fileLine ?? '', '+', bare),
      after.fileLine ?? otherSideFileLine(before.fileLine ?? '', '-', bare),
      `@@ -${hunkRange(before.count)} +${hunkRange(after.count)} @@`,
    ],
    before.lines,
    after.lines,
  )
  return `${lines.join('\n')}\n`
}

function mergeFileDiff(first: GitFileDiff, second: GitFileDiff) {
  const omitted = mergedOmission(sectionOmission(first), sectionOmission(second))
  if (omitted === undefined) {
    const merged: GitFileDiff = {
      path: first.path,
      diff: typeChangePatch(first, second) ?? joinPatches(first.diff, second.diff),
      additions: first.additions + second.additions,
      deletions: first.deletions + second.deletions,
    }
    return merged
  }
  const binary = omitted === 'binary'
  const merged: GitFileDiff = {
    path: first.path,
    diff: joinPatches(headerOf(first), headerOf(second)),
    additions: binary ? 0 : first.additions + second.additions,
    deletions: binary ? 0 : first.deletions + second.deletions,
    omitted,
  }
  return merged
}

/**
 * One row per path, in the order each path first came. Git prints a file whose type changed (a
 * file a symlink replaced, or the reverse) as two sections, its deletion and its creation; the
 * diff panel keys a card by path, and two cards of one path take the whole panel down.
 *
 * A merged row sums the counts, as `--numstat` and Status count the path, and a type change is
 * written as one modification holding both sides (`typeChangePatch`); other sections are joined. If a
 * section has no lines the row has none either: its headers, so no partial file passes for a
 * whole one. A binary side makes the row binary with no line counts, as `git diff --numstat`
 * (`-`) and Status count it; a row too large to show keeps both sections' counts.
 */
export function mergeFileDiffsByPath(files: readonly GitFileDiff[]) {
  const byPath = new Map<string, GitFileDiff>()
  for (const file of files) {
    const known = byPath.get(file.path)
    byPath.set(file.path, known === undefined ? file : mergeFileDiff(known, file))
  }
  return byPath.size === files.length ? files : [...byPath.values()]
}
