/**
 * Splitting another tool's memory file into entries and turning each entry into a draft note
 * (#622 slice 16, decision 8): deterministic, no model. Hermes Agent's files split on `§`; any
 * other Markdown file splits into top-level bullets and paragraphs under the nearest heading.
 */
import { match } from '@diegogbrisa/ts-match'
import { NOTE_DETAILS_MAX_LENGTH, NOTE_TEXT_MAX_LENGTH, noteTextAsOneLine } from './note'

/** One entry of a memory file, as it was written, and the heading it sits under. */
export interface ImportedEntry {
  readonly body: string
  readonly section?: string
}

export interface ImportedNoteDraft {
  readonly text: string
  readonly details?: string
  /** The text is shorter than the entry; the details hold the whole entry. */
  readonly shortened: boolean
}

const BYTE_ORDER_MARK = /^\uFEFF/u
const LINE_BREAK = /\r\n?|\n/gu

function linesOf(raw: string) {
  return raw.replace(BYTE_ORDER_MARK, '').split(LINE_BREAK)
}

const HERMES_DELIMITER_LINE = /^\s*§\s*$/u
const HERMES_RULE_LINE = /^═+\s*$/u
const HERMES_HEADER_LINE = /^(?:MEMORY \(your personal notes\)|USER PROFILE \(who the user is\))/u

function isHermesHeader(line: string) {
  return HERMES_RULE_LINE.test(line) || HERMES_HEADER_LINE.test(line)
}

/** The entries of a Hermes Agent `MEMORY.md` or `USER.md`. */
export function hermesMemoryEntries(raw: string) {
  const entries: ImportedEntry[] = []
  let current: string[] = []
  const finish = () => {
    const body = current.join('\n').trim()
    if (body) entries.push({ body })
    current = []
  }
  for (const line of linesOf(raw)) {
    if (HERMES_DELIMITER_LINE.test(line)) {
      finish()
      continue
    }
    if (!isHermesHeader(line)) current.push(line)
  }
  finish()
  return entries
}

const FRONTMATTER_FENCE = /^---\s*$/u
const HTML_COMMENT = /<!--[\s\S]*?-->/gu
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/u
const HEADING_TEXT_GROUP = 2
const THEMATIC_BREAK = /^ {0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,}|=+\s*)$/u
const TOP_LEVEL_BULLET = /^ ?(?:[-*+]|\d{1,9}[.)])(?:\s+|$)/u
const CODE_FENCE = /^ {0,3}(```|~~~)/u
const INDENTED = /^(?: {2,}|\t)/u
const BLANK = /^\s*$/u

function withoutFrontmatter(lines: readonly string[]) {
  if (!FRONTMATTER_FENCE.test(lines[0] ?? '')) return lines
  const end = lines.findIndex((line, index) => index > 0 && FRONTMATTER_FENCE.test(line))
  return end === -1 ? lines : lines.slice(end + 1)
}

function dedented(lines: readonly string[]) {
  const indents = lines
    .filter((line) => !BLANK.test(line))
    .map((line) => line.length - line.trimStart().length)
  const shared = indents.length === 0 ? 0 : Math.min(...indents)
  return lines.map((line) => line.slice(Math.min(shared, line.length - line.trimStart().length)))
}

type BlockKind = 'bullet' | 'paragraph' | 'code'

interface MarkdownSplit {
  readonly entries: ImportedEntry[]
  section: string | undefined
  kind: BlockKind | null
  first: string
  rest: string[]
  blanks: number
  fence: string | null
}

function finishBlock(split: MarkdownSplit) {
  const rest = match(split.kind)
    .with('bullet', () => dedented(split.rest))
    .with('code', () => split.rest)
    .otherwise(() => split.rest.map((line) => line.trim()))
  const body = [split.first, ...rest].join('\n').trim()
  if (body) {
    split.entries.push({ body, ...(split.section === undefined ? {} : { section: split.section }) })
  }
  split.kind = null
  split.first = ''
  split.rest = []
  split.blanks = 0
}

function startBlock(split: MarkdownSplit, kind: BlockKind, first: string) {
  finishBlock(split)
  split.kind = kind
  split.first = first
}

function continueFence(split: MarkdownSplit, line: string) {
  split.rest.push(line)
  if (split.fence !== null && line.trimStart().startsWith(split.fence)) {
    split.fence = null
    finishBlock(split)
  }
}

function continuesBullet(split: MarkdownSplit, line: string) {
  return split.kind === 'bullet' && (INDENTED.test(line) || split.blanks === 0)
}

function readLine(split: MarkdownSplit, line: string) {
  if (split.fence !== null) return continueFence(split, line)
  if (BLANK.test(line)) {
    if (split.kind === 'bullet') split.blanks += 1
    else finishBlock(split)
    return
  }
  const heading = HEADING.exec(line)
  if (heading) {
    finishBlock(split)
    split.section = heading[HEADING_TEXT_GROUP] || undefined
    return
  }
  if (THEMATIC_BREAK.test(line)) return finishBlock(split)
  const fence = CODE_FENCE.exec(line)
  if (fence) {
    startBlock(split, 'code', line.trim())
    split.fence = fence[1] ?? null
    return
  }
  const bullet = TOP_LEVEL_BULLET.exec(line)
  if (bullet) return startBlock(split, 'bullet', line.slice(bullet[0].length).trim())
  if (continuesBullet(split, line)) {
    for (let blank = 0; blank < split.blanks; blank += 1) split.rest.push('')
    split.blanks = 0
    split.rest.push(line)
    return
  }
  if (split.kind === 'paragraph') return void split.rest.push(line)
  startBlock(split, 'paragraph', line.trim())
}

export function markdownNoteEntries(raw: string) {
  const split: MarkdownSplit = {
    entries: [],
    section: undefined,
    kind: null,
    first: '',
    rest: [],
    blanks: 0,
    fence: null,
  }
  const text = withoutFrontmatter(linesOf(raw)).join('\n').replace(HTML_COMMENT, '')
  for (const line of text.split('\n')) readLine(split, line)
  finishBlock(split)
  return split.entries
}

const ELLIPSIS = '…'
const FIRST_SENTENCE = /^.+?[.!?](?=\s|$)/u
const DETAILS_SEPARATOR = '\n\n'

function shortLine(line: string) {
  if (line.length <= NOTE_TEXT_MAX_LENGTH) return line
  const sentence = FIRST_SENTENCE.exec(line)?.[0]
  if (sentence !== undefined && sentence.length <= NOTE_TEXT_MAX_LENGTH) return sentence
  const room = line.slice(0, NOTE_TEXT_MAX_LENGTH - ELLIPSIS.length)
  const lastSpace = room.lastIndexOf(' ')
  return `${(lastSpace > 0 ? room.slice(0, lastSpace) : room).trimEnd()}${ELLIPSIS}`
}

function sectionLine(entry: ImportedEntry) {
  return entry.section === undefined ? undefined : `Section: ${entry.section}`
}

function fitted(text: string, room: number) {
  return text.length <= room ? text : `${text.slice(0, room - ELLIPSIS.length)}${ELLIPSIS}`
}

function detailsOf(body: string, section: string | undefined) {
  if (section === undefined) return fitted(body, NOTE_DETAILS_MAX_LENGTH)
  const room = NOTE_DETAILS_MAX_LENGTH - section.length - DETAILS_SEPARATOR.length
  return `${fitted(body, room)}${DETAILS_SEPARATOR}${section}`
}

/** `entry` as a note: its first line (shortened to fit) as the text. */
export function importedNoteDraft(entry: ImportedEntry) {
  const body = entry.body.trim()
  const firstLine = noteTextAsOneLine(body.split('\n')[0] ?? '')
  const text = shortLine(firstLine)
  const shortened = text !== noteTextAsOneLine(body)
  const section = sectionLine(entry)
  const details = shortened ? detailsOf(body, section) : section
  const draft: ImportedNoteDraft = {
    text,
    ...(details === undefined ? {} : { details }),
    shortened,
  }
  return draft
}

const CURLY_SINGLE = /[‘’‚‛]/gu
const CURLY_DOUBLE = /[“”„‟]/gu
const CLOSING_PUNCTUATION = /[\s.!;:,]+$/u

export function importedNoteKey(text: string) {
  return noteTextAsOneLine(text)
    .normalize('NFKC')
    .replace(CURLY_SINGLE, "'")
    .replace(CURLY_DOUBLE, '"')
    .replace(CLOSING_PUNCTUATION, '')
    .toLowerCase()
}
