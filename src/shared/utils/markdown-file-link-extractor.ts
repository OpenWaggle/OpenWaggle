/**
 * Extracts Markdown file-link destinations (inline and reference-style) while ignoring fenced code
 * blocks and inline code spans so basename disambiguation matches rendered conversation links.
 */
import { parseMarkdownFileLink } from './markdown-file-links'

const FENCE_OPEN_PATTERN = /^[ ]{0,3}(`{3,}|~{3,})(.*)$/u
const FENCE_CLOSE_PATTERN = /^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/u
const REF_DEFINITION_PATTERN = /^[ ]{0,3}\[([^\]\n]+)\]:[ \t]*(?:<([^>\n]+)>|([^\s\n]+))(?:\s|$)/u
const LINK_OR_REFERENCE_PATTERN =
  /!?\[[^\]]*\]\(\s*(?:<([^>\n]+)>|([^\s)\n]+))|!?\[([^\]]*)\]\[([^\]\n]*)\]|!?\[([^\]\n]+)\]/gu

const FENCE_INFO_GROUP = 2
const DEF_ANGLE_GROUP = 2
const DEF_BARE_GROUP = 3
const INLINE_ANGLE_GROUP = 1
const INLINE_BARE_GROUP = 2
const REF_LABEL_GROUP = 3
const REF_ID_GROUP = 4
const SHORTCUT_REF_GROUP = 5

interface CodeFence {
  readonly char: string
  readonly length: number
}

function normalizeReferenceLabel(label: string) {
  return label.trim().replace(/\s+/gu, ' ').toLowerCase()
}

function matchFenceOpen(line: string) {
  const match = FENCE_OPEN_PATTERN.exec(line)
  const fence = match?.[1]
  if (!fence) return null
  const char = fence[0]
  if (!char) return null
  const info = match[FENCE_INFO_GROUP] ?? ''
  if (char === '`' && info.includes('`')) return null
  return { char, length: fence.length }
}

function isFenceClose(line: string, fence: CodeFence) {
  const match = FENCE_CLOSE_PATTERN.exec(line)
  const closing = match?.[1]
  return Boolean(closing && closing.startsWith(fence.char) && closing.length >= fence.length)
}

function stripInlineCodeSpans(text: string) {
  if (!text.includes('`')) return text
  let result = ''
  let index = 0
  while (index < text.length) {
    if (text[index] !== '`') {
      result += text[index]
      index += 1
      continue
    }
    let ticksEnd = index
    while (ticksEnd < text.length && text[ticksEnd] === '`') ticksEnd += 1
    const tickRun = text.slice(index, ticksEnd)
    const closingStart = findClosingBacktickRun(text, ticksEnd, tickRun.length)
    if (closingStart < 0) {
      result += tickRun
      index = ticksEnd
      continue
    }
    result += ' '
    index = closingStart + tickRun.length
  }
  return result
}

function findClosingBacktickRun(text: string, fromIndex: number, tickLength: number) {
  let cursor = fromIndex
  while (cursor < text.length) {
    const start = text.indexOf('`', cursor)
    if (start < 0) return -1
    let end = start
    while (end < text.length && text[end] === '`') end += 1
    if (end - start === tickLength) return start
    cursor = end
  }
  return -1
}

function collectNonCodeBodyAndDefinitions(markdown: string) {
  const definitions = new Map<string, string>()
  const bodyLines: string[] = []
  let activeFence: CodeFence | null = null

  for (const rawLine of markdown.split('\n')) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    if (activeFence) {
      if (isFenceClose(line, activeFence)) activeFence = null
      continue
    }
    const openedFence = matchFenceOpen(line)
    if (openedFence) {
      activeFence = openedFence
      continue
    }
    const defMatch = REF_DEFINITION_PATTERN.exec(line)
    const defLabel = defMatch?.[1]
    const defHref = defMatch?.[DEF_ANGLE_GROUP] ?? defMatch?.[DEF_BARE_GROUP]
    if (defLabel && defHref) {
      const key = normalizeReferenceLabel(defLabel)
      if (!definitions.has(key)) definitions.set(key, defHref)
      continue
    }
    bodyLines.push(line)
  }

  return { body: stripInlineCodeSpans(bodyLines.join('\n')), definitions }
}

function resolveMatchedHref(match: RegExpExecArray, definitions: ReadonlyMap<string, string>) {
  const inlineHref = match[INLINE_ANGLE_GROUP] ?? match[INLINE_BARE_GROUP]
  if (inlineHref !== undefined) return inlineHref
  const explicitRef = match[REF_ID_GROUP]
  if (explicitRef !== undefined) {
    const refKey = explicitRef.length > 0 ? explicitRef : (match[REF_LABEL_GROUP] ?? '')
    return refKey.length > 0 ? definitions.get(normalizeReferenceLabel(refKey)) : undefined
  }
  const shortcutRef = match[SHORTCUT_REF_GROUP]
  return shortcutRef !== undefined
    ? definitions.get(normalizeReferenceLabel(shortcutRef))
    : undefined
}

/** Extracts file-link paths from Markdown inline and reference links for basename disambiguation. */
export function extractMarkdownFileLinkPaths(markdown: string) {
  const paths: string[] = []
  if (!markdown.includes('[')) return paths
  const { body, definitions } = collectNonCodeBodyAndDefinitions(markdown)
  if (!body.includes('](') && definitions.size === 0) return paths

  for (const match of body.matchAll(LINK_OR_REFERENCE_PATTERN)) {
    if (match[0].startsWith('!')) continue
    const rawHref = resolveMatchedHref(match, definitions)
    if (!rawHref) continue
    const parsed = parseMarkdownFileLink(rawHref)
    if (parsed) paths.push(parsed.path)
  }
  return paths
}
