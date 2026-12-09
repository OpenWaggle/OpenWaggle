import { StringDecoder } from 'node:string_decoder'
import type { GitDiffOmission, GitFileDiff } from '@shared/types/git'

const DIFF_HEADER_PREFIX = 'diff --git '
const QUOTED_NEW_PATH_MARKER = ' "b/'
const PLAIN_NEW_PATH = / b\/(.+)$/u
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

/** The new path of a `diff --git a/<old> b/<new>` line, quoted or not. */
export function diffHeaderPath(line: string) {
  const rest = line.slice(DIFF_HEADER_PREFIX.length)
  if (rest.endsWith('"')) {
    const start = rest.lastIndexOf(QUOTED_NEW_PATH_MARKER)
    if (start !== -1) return unquoteGitPath(rest.slice(start + QUOTED_NEW_PATH_MARKER.length, -1))
  }
  return PLAIN_NEW_PATH.exec(rest)?.[1] ?? rest.trim()
}

interface FileBuilder {
  readonly path: string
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
 * files while all kept content stays within `budgetUnits` (UTF-16 code units). A file that would
 * pass it keeps only its header and is marked `too-large`; a file Git calls binary is marked
 * `binary`. Every file keeps its added and removed line counts, so one oversized file never fails
 * the whole diff and the answer never grows past the budget plus the headers.
 */
export function createBoundedDiffParser(budgetUnits: number) {
  const decoder = new StringDecoder('utf8')
  const files: GitFileDiff[] = []
  let remaining = budgetUnits
  let pending = ''
  let current: FileBuilder | null = null

  const finishFile = () => {
    if (current !== null) files.push(fileDiffOf(current))
    current = null
  }

  const keepBodyLine = (file: FileBuilder, line: string) => {
    if (file.omitted !== undefined) return
    const units = line.length + 1
    if (units <= remaining) {
      file.body.push(line)
      file.bodyUnits += units
      remaining -= units
      return
    }
    // Too large: what this file already kept goes back to the budget for the files after it.
    remaining += file.bodyUnits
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
      if (line.startsWith('Binary files ') || line === 'GIT binary patch') file.omitted = 'binary'
      return
    }
    file.inHeader = false
    if (line.startsWith('+')) file.additions += 1
    if (line.startsWith('-')) file.deletions += 1
    keepBodyLine(file, line)
  }

  return {
    push(chunk: Buffer) {
      const lines = (pending + decoder.write(chunk)).split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) readLine(line)
    },
    /** The files read so far, the last one included; call once Git's output ended. */
    end() {
      pending += decoder.end()
      if (pending !== '') readLine(pending)
      pending = ''
      finishFile()
      return files
    },
  }
}
