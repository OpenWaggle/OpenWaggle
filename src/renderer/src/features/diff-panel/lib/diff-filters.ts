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

/**
 * True when every hunk in `patch` changes only whitespace (added and removed lines match once
 * whitespace is stripped). Header-only / omitted diffs return false so they are never hidden.
 */
export function isWhitespaceOnlyDiff(patch: string) {
  const lines = patch.split('\n')
  const removed: string[] = []
  const added: string[] = []
  let inHunk = false

  for (const line of lines) {
    if (HUNK_HEADER_LINE.test(line)) {
      inHunk = true
      continue
    }
    if (!inHunk) continue
    if (line.startsWith('+') && !line.startsWith('+++')) {
      added.push(normalizeWhitespace(line.slice(1)))
      continue
    }
    if (line.startsWith('-') && !line.startsWith('---')) {
      removed.push(normalizeWhitespace(line.slice(1)))
    }
  }

  if (added.length === 0 && removed.length === 0) return false
  return added.join('\n') === removed.join('\n')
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
