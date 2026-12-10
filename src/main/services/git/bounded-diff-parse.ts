import { StringDecoder } from 'node:string_decoder'
import type { GitDiffOmission, GitFileDiff } from '@shared/types/git'
import { DIFF_GIT_MAX_BUFFER, GIT_RAW_PATHS } from './status-constants'

const DIFF_HEADER_PREFIX = 'diff --git '
/** The prefix of each half of the header: the diff is run with `--src-prefix=a/ --dst-prefix=b/`. */
const SIDE_PREFIX_LENGTH = 2
/** `a/<path> b/<path>`: two halves of equal length around one space. */
const HEADER_HALVES = 2
/** Header lines that name the new path of a renamed or copied file, where the halves differ. */
const NEW_PATH_LINES = ['rename to ', 'copy to '] as const
/**
 * What a row costs in the answer besides its header and path: the JSON keys and counts. Counted
 * against the header budget so the number of rows is bounded as well as their text.
 */
const ROW_OVERHEAD_UNITS = 64
const OCTAL_RADIX = 8
const OCTAL_DIGITS = 3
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
function unquoteGitPath(quoted: string) {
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

/**
 * A partial line is dropped as too long only past this many units too, so header lines (two paths
 * of at most a few KiB) are read whole after the content budget is spent.
 */
const LONG_LINE_FLOOR_UNITS = 64 * 1024

/**
 * The path of a `diff --git a/<path> b/<path>` line. Both halves name the same path unless the file
 * was renamed or copied (then the `rename to` or `copy to` line names it), so the second half is
 * the second half of the line: a path containing ` b/` cannot mislead it.
 */
export function diffHeaderPath(line: string) {
  const rest = line.slice(DIFF_HEADER_PREFIX.length)
  const second = rest.slice(Math.ceil(rest.length / HEADER_HALVES))
  const quoted = second.startsWith('"')
  const withoutQuotes = quoted ? second.slice(1, -1) : second
  const relative = withoutQuotes.slice(SIDE_PREFIX_LENGTH)
  return quoted ? unquoteGitPath(relative) : relative
}

/** The new path a `rename to` or `copy to` header line names, or null for another line. */
function newPathOf(line: string) {
  const prefix = NEW_PATH_LINES.find((candidate) => line.startsWith(candidate))
  return prefix === undefined ? null : headerPathText(line.slice(prefix.length))
}

/**
 * What one working-tree diff may hold, shared by the parsers of its Git runs: content (the lines
 * of each file) and headers (each row's header, path and keys), both in UTF-16 code units.
 * `overflowed` says the headers passed theirs, so the answer cannot list every file.
 */
export interface DiffBudget {
  contentUnits: number
  headerUnits: number
  overflowed: boolean
}

export function createDiffBudget(contentUnits: number, headerUnits: number) {
  const budget: DiffBudget = { contentUnits, headerUnits, overflowed: false }
  return budget
}

/** Counts a row's header, path and keys against the header units. */
export function chargeRow(budget: DiffBudget, headerUnits: number, filePath: string) {
  budget.headerUnits -= headerUnits + filePath.length + ROW_OVERHEAD_UNITS
  if (budget.headerUnits < 0) budget.overflowed = true
}

interface FileBuilder {
  path: string
  readonly header: string[]
  body: string[]
  bodyUnits: number
  additions: number
  deletions: number
  inHeader: boolean
  omitted: GitDiffOmission | undefined
}

function fileDiffOf(file: FileBuilder) {
  const lines = file.omitted === undefined ? [...file.header, ...file.body] : file.header
  const diff: GitFileDiff = {
    path: file.path,
    diff: `${lines.join('\n')}\n`,
    additions: file.additions,
    deletions: file.deletions,
    ...(file.omitted === undefined ? {} : { omitted: file.omitted }),
  }
  return diff
}

/**
 * Splits a unified diff that arrives in pieces into one entry per file, keeping the content of
 * files while all kept content stays within the budget's content units. A file that would pass
 * them keeps only its header and is marked `too-large`; a file Git calls binary is marked `binary`.
 * Every file keeps its added and removed line counts, so one oversized file never fails the whole
 * diff. Headers count against the header units; past them the budget is marked `overflowed`.
 */
export function createBoundedDiffParser(budget: DiffBudget) {
  const decoder = new StringDecoder('utf8')
  const files: GitFileDiff[] = []
  let pending = ''
  /** In a line longer than the content left, which is read up to its newline and dropped. */
  let dropping = false
  let current: FileBuilder | null = null

  const finishFile = () => {
    if (current === null) return
    const headerUnits = current.header.reduce((units, line) => units + line.length + 1, 0)
    chargeRow(budget, headerUnits, current.path)
    if (!budget.overflowed) files.push(fileDiffOf(current))
    current = null
  }

  const keepBodyLine = (file: FileBuilder, line: string) => {
    if (file.omitted !== undefined) return
    const units = line.length + 1
    if (units <= budget.contentUnits) {
      file.body.push(line)
      file.bodyUnits += units
      budget.contentUnits -= units
      return
    }
    // Too large: what this file already kept goes back to the budget for the files after it.
    budget.contentUnits += file.bodyUnits
    file.body = []
    file.bodyUnits = 0
    file.omitted = 'too-large'
  }

  const readLine = (line: string) => {
    if (line.startsWith(DIFF_HEADER_PREFIX)) {
      finishFile()
      current = {
        path: diffHeaderPath(line),
        header: [line],
        body: [],
        bodyUnits: 0,
        additions: 0,
        deletions: 0,
        inHeader: true,
        omitted: undefined,
      }
      return
    }
    const file = current
    if (file === null) return
    if (file.inHeader && !line.startsWith('@@')) {
      file.header.push(line)
      file.path = newPathOf(line) ?? file.path
      if (line.startsWith('Binary files ') || line === 'GIT binary patch') file.omitted = 'binary'
      return
    }
    file.inHeader = false
    if (line.startsWith('+')) file.additions += 1
    if (line.startsWith('-')) file.deletions += 1
    keepBodyLine(file, line)
  }

  /*
   * A text converter can print any amount with no newline, past the size checks Git makes. A line
   * that already passes the content left is counted now (its file becomes too-large) and the rest
   * of it is dropped as it arrives, so memory and time stay linear and bounded.
   */
  const dropLongLine = () => {
    if (pending.length < Math.max(budget.contentUnits, LONG_LINE_FLOOR_UNITS)) return
    if (current !== null) current.inHeader = false
    readLine(pending)
    pending = ''
    dropping = true
  }

  return {
    push(chunk: Buffer) {
      let text = decoder.write(chunk)
      if (dropping) {
        const end = text.indexOf('\n')
        if (end === -1) return
        dropping = false
        text = text.slice(end + 1)
      }
      const last = text.lastIndexOf('\n')
      if (last === -1) {
        pending += text
        dropLongLine()
        return
      }
      const lines = (pending + text.slice(0, last)).split('\n')
      pending = text.slice(last + 1)
      for (const line of lines) readLine(line)
      dropLongLine()
    },
    /** The files read so far, the last one included; call once Git's output ended. */
    end() {
      pending += dropping ? '' : decoder.end()
      if (pending !== '') readLine(pending)
      pending = ''
      finishFile()
      return files
    },
  }
}

/**
 * The content the working-tree diff keeps, in UTF-16 code units: the 8 MiB the whole diff was
 * allowed before. A file past it is listed without content. Also Git's `core.bigFileThreshold`
 * for the diff, so Git does not load a larger file to diff it and calls it binary instead.
 */
export const WORKING_TREE_DIFF_BUDGET = DIFF_GIT_MAX_BUFFER

/**
 * The headers, paths and keys of the rows, in UTF-16 code units: about 12,000 rows of a usual
 * size. With the content budget, an answer whose every character JSON escapes to six bytes stays
 * near 60 MiB, under the 64 MiB Local Session message limit. Past it the answer is diff-too-large.
 */
export const WORKING_TREE_DIFF_HEADER_BUDGET = 2 * 1024 * 1024

/**
 * Untracked files the working-tree diff lists and reads. Git reads each one under the 2-minute
 * read limit, and 1,000 files already average 8 KiB each of the budget; past it, a folder of
 * generated files would only add rows without content. The rest are counted, not listed.
 */
export const UNTRACKED_DIFF_FILE_LIMIT = 1_000

/**
 * Settings of the person's that would change the output the parser reads, pinned: the `a/` and
 * `b/` prefixes (`diff.noprefix`, `diff.mnemonicPrefix`), colour, the submodule format
 * (`diff.submodule=log` prints no `diff --git` header), paths relative to a folder, external diff
 * tools, and blank context lines written without their space. A text conversion
 * (`diff.<driver>.textconv`) is kept, as the Branch tab keeps it: it changes the lines of a
 * hunk, not the header grammar, and a converted binary file is read as text.
 */
export const PINNED_DIFF_CONFIG = [
  ...GIT_RAW_PATHS,
  '-c',
  'diff.suppressBlankEmpty=false',
  '-c',
  `core.bigFileThreshold=${String(WORKING_TREE_DIFF_BUDGET)}`,
] as const

export const PINNED_DIFF_OPTIONS = [
  '--patch',
  '--no-color',
  '--src-prefix=a/',
  '--dst-prefix=b/',
  '--submodule=short',
  '--no-relative',
  '--no-ext-diff',
] as const

/** No lines counted: a row without content whose lines Git could not count. */
export const NO_LINES = { additions: 0, deletions: 0 } as const

/**
 * A row for a file with no content to show: Git's header, a new file's unless `newFile` is false
 * (a changed tracked file), and nothing else.
 */
export function headerOnlyRow(
  filePath: string,
  omitted: GitDiffOmission,
  counts: { readonly additions: number; readonly deletions: number } = NO_LINES,
  newFile = true,
) {
  const mode = omitted === 'nested-repository' ? '160000' : '100644'
  const quoted = JSON.stringify(filePath).slice(1, -1)
  const row: GitFileDiff = {
    path: filePath,
    diff: `diff --git a/${quoted} b/${quoted}\n${newFile ? `new file mode ${mode}\n` : ''}`,
    additions: counts.additions,
    deletions: counts.deletions,
    omitted,
  }
  return row
}
