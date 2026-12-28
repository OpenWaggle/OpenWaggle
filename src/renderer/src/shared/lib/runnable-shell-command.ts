import { TERMINAL } from '@shared/constants/resource-limits'
import type { Element } from 'hast'

const RUNNABLE_SHELL_LANGUAGES = new Set([
  'sh',
  'bash',
  'zsh',
  'fish',
  'shell',
  'powershell',
  'pwsh',
])

const POWERSHELL_LANGUAGES = new Set(['powershell', 'pwsh'])

/**
 * Control characters (newlines, carriage returns, tabs, ESC, C0/C1), Unicode line/paragraph
 * separators, lone surrogates (which TextEncoder rewrites to U+FFFD), and invisible/ignorable
 * format characters (bidi overrides, zero-width marks, Hangul fillers, variation selectors) can
 * make a displayed shell block differ from what an interactive terminal executes or trigger
 * readline/ZLE tab completion.
 */
const UNSAFE_TERMINAL_CHAR_PATTERN =
  /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\p{Default_Ignorable_Code_Point}]/u

const OPENING_FENCE_PATTERN = /^(?:`{3,}|~{3,})/u
// One character class for the blockquote prefix prevents quadratic backtracking on `> ` lines.
const CLOSING_FENCE_PATTERN = /(?:^|[\r\n])([ \t>]*)(`{3,}|~{3,})[ \t\r]*$/u
const LINE_BREAK_PATTERN = /\r\n?|\n/gu

const LAST_CHAR_SLICE = -1
const FIRST_CHAR_INDEX = 0
const CLOSING_PREFIX_GROUP_INDEX = 1
const CLOSING_FENCE_GROUP_INDEX = 2
const utf8Encoder = new TextEncoder()

function lineBreakCount(text: string) {
  let count = 0
  for (const _match of text.matchAll(LINE_BREAK_PATTERN)) count += 1
  return count
}

function blockquoteDepth(prefix: string) {
  let depth = 0
  for (const character of prefix) {
    if (character === '>') depth += 1
  }
  return depth
}

function lineStartOffset(markdown: string, offset: number) {
  let cursor = offset
  while (cursor > 0) {
    const previous = markdown[cursor - 1]
    if (previous === '\n' || previous === '\r') break
    cursor -= 1
  }
  return cursor
}

function endsWithLineContinuation(command: string, normalizedLanguage: string) {
  return (
    command.endsWith('\\') ||
    (POWERSHELL_LANGUAGES.has(normalizedLanguage) && command.endsWith('`'))
  )
}

/** True when `language` names a shell whose single-line fenced blocks can run in a terminal. */
export function isRunnableShellLanguage(language: string | undefined) {
  return language !== undefined && RUNNABLE_SHELL_LANGUAGES.has(language.toLowerCase())
}

/**
 * Returns the single-line shell command to run in an interactive terminal, or `null` when the code
 * block is not a safe, complete single-line command for a supported shell language.
 */
export function extractRunnableShellCommand(language: string | undefined, rawCode: string) {
  if (!isRunnableShellLanguage(language) || language === undefined) return null
  const normalizedLanguage = language.toLowerCase()
  if (!rawCode.endsWith('\n')) return null
  const body = rawCode.slice(FIRST_CHAR_INDEX, LAST_CHAR_SLICE)
  const command = body.trim()
  if (command.length === 0 || endsWithLineContinuation(command, normalizedLanguage)) return null
  if (UNSAFE_TERMINAL_CHAR_PATTERN.test(body)) return null
  if (utf8Encoder.encode(`${command}\r`).byteLength > TERMINAL.MAX_INPUT_BYTES) return null
  return command
}

/** Extracts plain text from a `<pre>` HAST element's direct `<code>` child. */
export function hastPreCodeText(node: Element | undefined) {
  const codeElement = node?.children.find(
    (child): child is Element => child.type === 'element' && child.tagName === 'code',
  )
  if (!codeElement) return ''
  let text = ''
  for (const child of codeElement.children) {
    if (child.type === 'text') text += child.value
  }
  return text
}

function nodeSourceBounds(node: Element | undefined) {
  const start = node?.position?.start.offset
  const end = node?.position?.end.offset
  return start === undefined || end === undefined ? null : { start, end }
}

function matchingFenceTokens(source: string) {
  const opening = OPENING_FENCE_PATTERN.exec(source)?.[FIRST_CHAR_INDEX]
  const closingMatch = CLOSING_FENCE_PATTERN.exec(source)
  const closing = closingMatch?.[CLOSING_FENCE_GROUP_INDEX]
  if (opening === undefined || closing === undefined) return null
  if (opening[FIRST_CHAR_INDEX] !== closing[FIRST_CHAR_INDEX] || closing.length < opening.length) {
    return null
  }
  return { closingPrefix: closingMatch?.[CLOSING_PREFIX_GROUP_INDEX] ?? '' }
}

/**
 * True only when `node` came from a fenced Markdown code block with a matching closing fence in
 * `markdown`. Refuses unclosed (potentially truncated) fences, indented code blocks, and raw HTML
 * `<pre><code>` elements.
 */
export function isClosedCodeFence(node: Element | undefined, markdown: string, rawCode: string) {
  const bounds = nodeSourceBounds(node)
  if (bounds === null) return false
  const source = markdown.slice(bounds.start, bounds.end)
  const fence = matchingFenceTokens(source)
  if (fence === null) return false

  const openingLinePrefix = markdown.slice(lineStartOffset(markdown, bounds.start), bounds.start)
  return (
    blockquoteDepth(openingLinePrefix) === blockquoteDepth(fence.closingPrefix) &&
    // Only a real closing fence is omitted from parsed code; ignore a trailing CR from CRLF.
    lineBreakCount(source.replace(/\r$/u, '')) > lineBreakCount(rawCode)
  )
}
