import type { GitFileDiff } from '@shared/types/git'

/** Auto-collapse file cards above this threshold so huge diffs stay scannable. */
export const AUTO_COLLAPSE_FILE_THRESHOLD = 15

const TEST_FILE_PATTERN =
  /(?:^|\/)(?:__tests__|__mocks__|tests|test)\/|(?:\.|_)(?:test|spec)\.[^./]+$/iu

const HUNK_HEADER_LINE = /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/u

export function isTestFilePath(filePath: string) {
  return TEST_FILE_PATTERN.test(filePath)
}

function normalizeWhitespace(line: string) {
  return line.replace(/\s+/gu, '')
}

function blockMatchesWithoutWhitespace(removed: readonly string[], added: readonly string[]) {
  return removed.join('\n') === added.join('\n')
}

/**
 * True when every contiguous `-`/`+` edit block inside every hunk changes only whitespace.
 * Comparing block-by-block prevents moving code across hunks from being hidden as whitespace-only,
 * and inside hunks `+++`/`---` content lines (e.g. YAML `---` or `+++i`) are treated as real edits.
 */
export function isWhitespaceOnlyDiff(patch: string) {
  const lines = patch.split('\n')
  let removed: string[] = []
  let added: string[] = []
  let inHunk = false
  let sawAnyEdit = false

  const flushBlock = () => {
    if (removed.length === 0 && added.length === 0) return true
    sawAnyEdit = true
    const matches = blockMatchesWithoutWhitespace(removed, added)
    removed = []
    added = []
    return matches
  }

  for (const line of lines) {
    if (HUNK_HEADER_LINE.test(line)) {
      if (!flushBlock()) return false
      inHunk = true
      continue
    }
    if (!inHunk) continue
    if (line.startsWith('+')) {
      added.push(normalizeWhitespace(line.slice(1)))
      continue
    }
    if (line.startsWith('-')) {
      removed.push(normalizeWhitespace(line.slice(1)))
      continue
    }
    if (!flushBlock()) return false
  }

  if (!flushBlock()) return false
  return sawAnyEdit
}

export interface DiffFilterOptions {
  readonly query: string
  readonly hideTests: boolean
  readonly hideWhitespace: boolean
}

export function filterDiffFiles(files: readonly GitFileDiff[], options: DiffFilterOptions) {
  const needle = options.query.trim().toLocaleLowerCase()
  return files.filter((file) => {
    if (options.hideTests && isTestFilePath(file.path)) return false
    if (options.hideWhitespace && file.omitted === undefined && isWhitespaceOnlyDiff(file.diff)) {
      return false
    }
    if (needle.length > 0 && !file.path.toLocaleLowerCase().includes(needle)) return false
    return true
  })
}

/**
 * Extract a valid single-section unified patch (file headers + hunk at `hunkIndex`) suitable for
 * `git apply --cached` / `--reverse`. Returns null when `hunkIndex` is out of range.
 */
export function extractSingleHunkPatch(filePatch: string, hunkIndex: number) {
  const lines = filePatch.split('\n')
  const headerLines: string[] = []
  const hunks: string[][] = []
  let currentHunk: string[] | null = null

  for (const line of lines) {
    if (HUNK_HEADER_LINE.test(line)) {
      currentHunk = [line]
      hunks.push(currentHunk)
      continue
    }
    if (currentHunk === null) {
      headerLines.push(line)
    } else {
      currentHunk.push(line)
    }
  }

  const targetHunk = hunks[hunkIndex]
  if (targetHunk === undefined) return null
  const combined = [...headerLines, ...targetHunk].join('\n')
  return combined.endsWith('\n') ? combined : `${combined}\n`
}
