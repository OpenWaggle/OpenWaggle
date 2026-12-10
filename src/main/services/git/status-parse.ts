import { match } from '@diegogbrisa/ts-match'
import type { GitChangedFile, GitFileDiff, GitFileStatus } from '@shared/types/git'
import { sectionPath } from '@shared/utils/git-patch-paths'
import { isBinarySection } from '@shared/utils/turn-diff-parse'
import { stripSurroundingQuotes } from './shared'
import {
  GIT_NUMSTAT_PATH_OFFSET,
  GIT_PARSE_INT_RADIX,
  GIT_STATUS_CODE_WIDTH,
  GIT_STATUS_PATH_OFFSET,
} from './status-constants'

export interface ParsedPorcelainEntry {
  readonly path: string
  readonly status: GitFileStatus
  readonly staged: boolean
  readonly unstaged: boolean
  /** Where a rename came from, so a pathspec commit can cover the deletion too. */
  readonly renamedFrom?: string
  /** An unmerged path (a conflict): its own status code says less than that. */
  readonly unmerged?: boolean
}

export interface LineStats {
  readonly additions: number
  readonly deletions: number
}

/**
 * The path a rename came from, or null when the entry is not a rename.
 *
 * Porcelain v1 spells a rename either as `old -> new` or with a brace form such as
 * `dir/{old => new}.ts`; both have to be understood to reconstruct the source path.
 */
export function renameSourcePath(rawPath: string) {
  const trimmed = rawPath.trim()
  if (!trimmed) return null

  const brace = /\{([^{}]*?) => ([^{}]*?)\}/.exec(trimmed)
  if (brace) {
    const source = trimmed.replace(brace[0], brace[1] ?? '')
    return stripSurroundingQuotes(source.trim())
  }

  const arrow = trimmed.indexOf(' -> ')
  if (arrow === -1) return null
  return stripSurroundingQuotes(trimmed.slice(0, arrow).trim())
}

/** `dir//file.ts` -> `dir/file.ts`, and a trailing slash left by a removed final component. */
function collapseEmptySegments(pathValue: string) {
  return pathValue.replaceAll(/\/{2,}/g, '/').replace(/\/$/, '')
}

export function normalizeGitPath(rawPath: string) {
  const trimmed = rawPath.trim()
  if (!trimmed) return ''

  /*
   * The brace form can remove a path component: git compacts such a rename as `dir/{sub => }/file.ts`, and
   * substituting the second half leaves `dir//file.ts`, which matches no porcelain path - so the numstat
   * stats were attached to a phantom entry instead of the file.
   */
  const braceNormalized = collapseEmptySegments(
    trimmed.replaceAll(/\{([^{}]*?) => ([^{}]*?)\}/g, '$2'),
  )
  if (braceNormalized !== trimmed) return stripSurroundingQuotes(braceNormalized.trim())

  const renameTarget = findPlainRenameTarget(trimmed)
  return stripSurroundingQuotes(renameTarget ?? trimmed)
}

export function parsePorcelain(stdout: string) {
  if (stdout.includes('\0')) return parseNullDelimitedPorcelain(stdout)

  const entries: ParsedPorcelainEntry[] = []

  for (const line of nonEmptyTrimmedLines(stdout)) {
    const entry = parsePorcelainLine(line)
    if (entry) entries.push(entry)
  }

  return entries
}

export function parseNumstat(stdout: string) {
  if (stdout.includes('\0')) return parseNullDelimitedNumstat(stdout)

  const result = new Map<string, LineStats>()

  for (const line of nonEmptyTrimmedLines(stdout)) {
    const parsed = parseNumstatLine(line)
    if (parsed) result.set(parsed.path, parsed.stats)
  }

  return result
}

export function buildChangedFiles(
  porcelainEntries: readonly ParsedPorcelainEntry[],
  numstat: ReadonlyMap<string, LineStats>,
) {
  const byPath = new Map<string, ParsedPorcelainEntry>()
  for (const entry of porcelainEntries) {
    /*
     * After `git rm --cached`, a file is both a staged deletion and untracked. The deletion is what
     * a commit records and what the Changes panel shows, so it names the row.
     */
    if (entry.status === 'untracked' && byPath.has(entry.path)) continue
    byPath.set(entry.path, entry)
  }
  for (const path of numstat.keys()) {
    if (!byPath.has(path)) {
      byPath.set(path, { path, status: 'modified', staged: false, unstaged: true })
    }
  }

  return [...byPath.values()]
    .map((entry) => buildChangedFile(entry, numstat.get(entry.path)))
    .sort((a, b) => a.path.localeCompare(b.path))
}

export function parseUnifiedDiff(stdout: string) {
  const files: GitFileDiff[] = []
  // Lines end only at LF, as in Git: a multiline `^` and `.` stop at a CR, U+2028 or U+2029.
  const chunks = stdout.split(/(?<=^|\n)diff --git /u).filter(Boolean)

  for (const chunk of chunks) {
    const parsed = parseUnifiedDiffChunk(chunk)
    if (parsed) files.push(parsed)
  }

  return files
}

function nonEmptyTrimmedLines(stdout: string) {
  return stdout
    .split('\n')
    .map((line) => line.trimEnd())
    .filter(Boolean)
}

function parseNullDelimitedPorcelain(stdout: string) {
  const entries: ParsedPorcelainEntry[] = []
  const records = stdout.split('\0')

  let index = 0
  while (index < records.length) {
    const record = records[index] ?? ''
    index += 1
    if (!record) continue

    const isRenameOrCopy = porcelainRecordIsRenameOrCopy(record)
    const renamedFrom = isRenameOrCopy ? (records[index] ?? '') : ''
    if (isRenameOrCopy) index += 1

    const entry = parseNullDelimitedPorcelainRecord(record, renamedFrom)
    if (entry) entries.push(entry)
  }

  return entries
}

function parseNullDelimitedPorcelainRecord(record: string, renamedFrom: string) {
  if (record.length < GIT_STATUS_CODE_WIDTH) return null
  const x = record[0] ?? ' '
  const y = record[1] ?? ' '
  const rawPath = record.slice(GIT_STATUS_PATH_OFFSET)
  if (!rawPath) return null

  return buildPorcelainEntry(x, y, rawPath, renamedFrom || null)
}

function parseNullDelimitedNumstat(stdout: string) {
  const result = new Map<string, LineStats>()
  const records = stdout.split('\0')

  let index = 0
  while (index < records.length) {
    const record = records[index] ?? ''
    index += 1
    if (!record) continue

    const parsed = parseNullDelimitedNumstatRecord(record)
    if (!parsed) continue

    if (parsed.path) {
      result.set(parsed.path, parsed.stats)
      continue
    }

    // With `--numstat -z`, a rename is `<counts>\0<source>\0<destination>\0`.
    index += 1
    const target = records[index] ?? ''
    index += 1
    if (target) result.set(target, parsed.stats)
  }

  return result
}

function parseNullDelimitedNumstatRecord(record: string) {
  const firstTab = record.indexOf('\t')
  const secondTab = record.indexOf('\t', firstTab + 1)
  if (firstTab === -1 || secondTab === -1) return null

  return {
    path: record.slice(secondTab + 1),
    stats: {
      additions: parseLineCount(record.slice(0, firstTab)),
      deletions: parseLineCount(record.slice(firstTab + 1, secondTab)),
    },
  }
}

function findPlainRenameTarget(trimmed: string) {
  for (const delimiter of [' => ', ' -> ']) {
    if (!trimmed.includes(delimiter)) continue
    const candidate = trimmed.split(delimiter).pop()?.trim()
    if (candidate) return candidate
  }
  return null
}

function mapStatusCode(code: string) {
  return match(code)
    .with('M', 'T', () => 'modified' as const)
    .with('A', () => 'added' as const)
    .with('D', () => 'deleted' as const)
    .with('R', () => 'renamed' as const)
    .with('C', () => 'copied' as const)
    .with('?', () => 'untracked' as const)
    .otherwise(() => 'unknown' as const)
}

function porcelainRecordIsRenameOrCopy(record: string) {
  const x = record[0] ?? ' '
  const y = record[1] ?? ' '
  return x === 'R' || x === 'C' || y === 'R' || y === 'C'
}

/** Porcelain's unmerged states. */
const UNMERGED_CODES = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'])

function buildPorcelainEntry(x: string, y: string, path: string, renamedFrom: string | null) {
  return {
    path,
    status: mapStatusCode(x === '?' && y === '?' ? '?' : y !== ' ' ? y : x),
    staged: x !== ' ' && x !== '?',
    unstaged: y !== ' ',
    ...(renamedFrom === null ? {} : { renamedFrom }),
    ...(UNMERGED_CODES.has(x + y) ? { unmerged: true } : {}),
  }
}

function parsePorcelainLine(line: string) {
  if (line.length < GIT_STATUS_CODE_WIDTH) return null
  const x = line[0] ?? ' '
  const y = line[1] ?? ' '
  const rawPath = line.slice(GIT_STATUS_PATH_OFFSET).trim()
  /*
   * Only a rename or copy has a source path. Reading the ` -> ` form unconditionally mangled an
   * ordinary file whose own name contains that sequence: its path was truncated and a phantom source
   * invented, which would then be staged and committed.
   */
  const isRenameOrCopy = x === 'R' || x === 'C' || y === 'R' || y === 'C'
  const renamedFrom = isRenameOrCopy ? renameSourcePath(rawPath) : null
  // Only a rename or copy has the `old -> new` form to strip; anything else is a literal path.
  const path = isRenameOrCopy ? normalizeGitPath(rawPath) : stripSurroundingQuotes(rawPath)
  return buildPorcelainEntry(x, y, path, renamedFrom)
}

function parseNumstatLine(line: string) {
  const parts = line.split('\t')
  if (parts.length < GIT_STATUS_CODE_WIDTH) return null

  const rawPath = parts.slice(GIT_NUMSTAT_PATH_OFFSET).pop()?.trim()
  /*
   * A numstat line carries no status code, so a rename can only be recognised from the path shape. The
   * brace form is unambiguous; the bare ` => ` separator is what git emits for a whole-path rename, and
   * `git diff --numstat` never writes a literal ` => ` for anything else.
   */
  const path = rawPath ? normalizeGitPath(rawPath) : ''
  if (!path) return null

  return {
    path,
    stats: {
      additions: parseLineCount(parts[0]),
      deletions: parseLineCount(parts[1]),
    },
  }
}

function parseLineCount(value: string | undefined) {
  const parsed = Number.parseInt(value ?? '0', GIT_PARSE_INT_RADIX)
  return Number.isFinite(parsed) ? parsed : 0
}

function buildChangedFile(entry: ParsedPorcelainEntry, lineStats: LineStats | undefined) {
  return {
    path: entry.path,
    status: entry.status,
    staged: entry.staged,
    unstaged: entry.unstaged,
    additions: lineStats?.additions ?? 0,
    deletions: lineStats?.deletions ?? 0,
    ...(entry.renamedFrom === undefined ? {} : { renamedFrom: entry.renamedFrom }),
  } satisfies GitChangedFile
}

function parseUnifiedDiffChunk(chunk: string) {
  const lines = chunk.split('\n')
  const filePath = sectionPath(lines) ?? (lines[0] ?? '').trim()
  if (!filePath) return null

  const stats = countDiffStats(lines.slice(1))
  return {
    path: filePath,
    diff: `diff --git ${chunk}`,
    additions: stats.additions,
    deletions: stats.deletions,
    ...(isBinarySection(chunk) ? { omitted: 'binary' as const } : {}),
  }
}

function countDiffStats(lines: readonly string[]) {
  let additions = 0
  let deletions = 0

  for (const line of lines) {
    if (line.startsWith('+') && !line.startsWith('+++')) additions++
    if (line.startsWith('-') && !line.startsWith('---')) deletions++
  }

  return { additions, deletions }
}

/** `-Subproject commit <sha>` then `+Subproject commit <sha>-dirty`: the commit did not change. */
const DIRTY_ONLY_SUBMODULE =
  /(?<=^|\n)-Subproject commit ([0-9a-f]+)\n\+Subproject commit \1-dirty(?=\n|$)/u
/**
 * A header's `index <old>..<new>` line: every changed file has one, a dirty-only submodule none.
 * Both patterns start a line only after LF, as Git does, so a hunk line or a U+2028 path cannot.
 */
const INDEX_HEADER_LINE = /(?<=^|\n)index /u

/**
 * A submodule whose commit did not change, only its content, is +1 -1 in the patch (the `-dirty`
 * line) but 0 0 in `git diff --numstat`, which Status counts. Its row counts as Status does.
 */
export function withSubmoduleCounts(row: GitFileDiff) {
  if (INDEX_HEADER_LINE.test(row.diff) || !DIRTY_ONLY_SUBMODULE.test(row.diff)) return row
  const counted: GitFileDiff = { ...row, additions: 0, deletions: 0 }
  return counted
}
