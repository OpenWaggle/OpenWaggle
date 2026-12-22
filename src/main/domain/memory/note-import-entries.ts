/**
 * Splitting another tool's memory file into entries, for the import into Personal notes (#622
 * decision 8, maintainer decision 2026-12-18 Q20). Deterministic, no model: Hermes Agent's files
 * split on `§`; any other Markdown file splits into its top-level bullets and paragraphs, each with
 * the nearest heading above it. Frontmatter and empty entries are dropped. Nothing here reads a
 * file: callers pass its text.
 */
import { match } from '@diegogbrisa/ts-match'

/** One entry of a memory file, as it was written, and the heading it sits under. */
export interface ImportedEntry {
  readonly body: string
  readonly section?: string
}

const BYTE_ORDER_MARK = /^\uFEFF/u
const LINE_BREAK = /\r\n?|\n/gu

function linesOf(raw: string) {
  return raw.replace(BYTE_ORDER_MARK, '').split(LINE_BREAK)
}

/**
 * Hermes writes entries joined by a line holding only `§` (`ENTRY_DELIMITER = "\n§\n"`), so a `§`
 * inside an entry stays. Its prompt block adds a ruled header with the store's usage; a file with
 * that header pasted back in is read without it.
 */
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

/** The text after a frontmatter block at the very top, or all of it when there is none. */
function withoutFrontmatter(lines: readonly string[]) {
  if (!FRONTMATTER_FENCE.test(lines[0] ?? '')) return lines
  const end = lines.findIndex((line, index) => index > 0 && FRONTMATTER_FENCE.test(line))
  return end === -1 ? lines : lines.slice(end + 1)
}

/** Lines of a bullet's body without the indentation they share, so nested bullets read flat. */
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
  /** Blank lines seen since the block's last line; a bullet keeps them if indented text follows. */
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

/** A line inside a fenced code block: kept as written until the fence closes. */
function continueFence(split: MarkdownSplit, line: string) {
  split.rest.push(line)
  if (split.fence !== null && line.trimStart().startsWith(split.fence)) {
    split.fence = null
    finishBlock(split)
  }
}

/** Indented text under a bullet, after a blank line or not, belongs to it. */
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

/**
 * The entries of a Markdown memory file, such as OpenClaw's `MEMORY.md`: each top-level bullet
 * with the lines under it, and each paragraph, under the nearest heading above it. Headings,
 * frontmatter, HTML comments, rules and empty bullets are left out; a fenced code block is one
 * entry.
 */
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
