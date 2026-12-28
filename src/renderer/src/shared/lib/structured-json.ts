import { BYTES_PER_KIBIBYTE } from '@shared/constants/resource-limits'

const MAX_STRUCTURED_JSON_CHARS = 512 * BYTES_PER_KIBIBYTE
const MAX_EMBEDDED_JSON_CHARS = 256 * BYTES_PER_KIBIBYTE
const EMBEDDED_SEARCH_MAX_DEPTH = 4
const EMBEDDED_SEARCH_NODE_BUDGET = 200
const SMALL_JSON_MAX_PRETTY_LINES = 12
const JSON_INDENT_SPACES = 2
const MAX_PREVIEW_CHARS = 110
const MAX_SPLIT_CANDIDATES = 8
const KIB_DECIMAL_DIGITS = 1
const FENCE_LENGTH = 3
const MIN_PREAMBLE_AND_JSON_LINES = 2
const SINGLE_BYTE_TEXT_FALLBACK = 0

export type StructuredJsonViewMode = 'source' | 'tree'

export interface StructuredJsonSummary {
  readonly isArray: boolean
  readonly entryCount: number
  readonly byteSize: number
  readonly prettyLineCount: number
  readonly hasEmbeddedJson: boolean
  readonly previewText: string
  readonly defaultExpanded: boolean
  readonly defaultMode: StructuredJsonViewMode
}

export interface SplitUserMessageJsonResult {
  readonly preamble: string
  readonly rawJson: string
  readonly parsed: object
  readonly serialized: string
  readonly summary: StructuredJsonSummary
}

function looksLikeJsonContainer(trimmed: string) {
  return (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  )
}

/** Parse a string that is strictly a JSON object or array, bounded by `maxChars`. */
export function parseStructuredJsonObjectOrArray(
  raw: string,
  maxChars = MAX_STRUCTURED_JSON_CHARS,
) {
  if (raw.length === SINGLE_BYTE_TEXT_FALLBACK || raw.length > maxChars) return null
  const trimmed = raw.trim()
  if (!looksLikeJsonContainer(trimmed)) return null
  try {
    const parsed: unknown = JSON.parse(trimmed)
    return parsed !== null && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

/** Parse a JSON-encoded string value inside a JSON tree when it holds an object or array. */
export function tryParseEmbeddedJson(value: unknown) {
  if (typeof value !== 'string') return null
  return parseStructuredJsonObjectOrArray(value, MAX_EMBEDDED_JSON_CHARS)
}

function scanForEmbeddedJson(value: unknown, depth: number, budget: { remaining: number }) {
  if (budget.remaining <= SINGLE_BYTE_TEXT_FALLBACK || depth > EMBEDDED_SEARCH_MAX_DEPTH) {
    return false
  }
  budget.remaining -= 1
  if (typeof value === 'string') {
    return tryParseEmbeddedJson(value) !== null
  }
  if (value === null || typeof value !== 'object') return false
  if (Array.isArray(value)) {
    for (const item of value) {
      if (scanForEmbeddedJson(item, depth + 1, budget)) return true
    }
    return false
  }
  for (const [, entryValue] of Object.entries(value)) {
    if (scanForEmbeddedJson(entryValue, depth + 1, budget)) return true
  }
  return false
}

function countLines(text: string) {
  let count = 1
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) === '\n'.charCodeAt(0)) count += 1
  }
  return count
}

function compactPreviewText(parsed: object, rawJson: string) {
  if (!Array.isArray(parsed)) {
    for (const [key, value] of Object.entries(parsed)) {
      if (key === 'instructions' && typeof value === 'string' && value.trim()) {
        const compact = `instructions: "${value.trim()}"`
        return compact.length > MAX_PREVIEW_CHARS
          ? `${compact.slice(0, MAX_PREVIEW_CHARS)}...`
          : compact
      }
    }
  }
  const singleLine = rawJson.replace(/\s+/gu, ' ').trim()
  return singleLine.length > MAX_PREVIEW_CHARS
    ? `${singleLine.slice(0, MAX_PREVIEW_CHARS)}...`
    : singleLine
}

/** Format a compact byte size label for JSON cards and attachment modals. */
export function formatCompactByteSize(bytes: number) {
  if (bytes < BYTES_PER_KIBIBYTE) return `${String(bytes)} B`
  const kib = bytes / BYTES_PER_KIBIBYTE
  if (kib < BYTES_PER_KIBIBYTE) return `${kib.toFixed(KIB_DECIMAL_DIGITS)} KB`
  return `${(kib / BYTES_PER_KIBIBYTE).toFixed(KIB_DECIMAL_DIGITS)} MB`
}

/** Summarize a parsed JSON object/array for card chrome and default collapsed/tab behavior. */
export function summarizeStructuredJson(parsed: object, rawJson: string) {
  const serialized = JSON.stringify(parsed, null, JSON_INDENT_SPACES)
  const isArray = Array.isArray(parsed)
  const entryCount = isArray ? parsed.length : Object.keys(parsed).length
  const prettyLineCount = countLines(serialized)
  const hasEmbeddedJson = scanForEmbeddedJson(parsed, 0, {
    remaining: EMBEDDED_SEARCH_NODE_BUDGET,
  })
  const defaultExpanded = prettyLineCount <= SMALL_JSON_MAX_PRETTY_LINES && !hasEmbeddedJson
  const summary: StructuredJsonSummary = {
    isArray,
    entryCount,
    byteSize: new TextEncoder().encode(rawJson).byteLength,
    prettyLineCount,
    hasEmbeddedJson,
    previewText: compactPreviewText(parsed, rawJson),
    defaultExpanded,
    defaultMode: defaultExpanded ? 'source' : 'tree',
  }
  return { serialized, summary }
}

function isLineInsideFence(lines: readonly string[], targetLineIndex: number) {
  let openFence: '`' | '~' | null = null
  const backtickFence = '`'.repeat(FENCE_LENGTH)
  const tildeFence = '~'.repeat(FENCE_LENGTH)
  for (let index = 0; index < targetLineIndex; index += 1) {
    const trimmed = lines[index]?.trimStart() ?? ''
    if (trimmed.startsWith(backtickFence)) {
      openFence = openFence === '`' ? null : openFence === null ? '`' : openFence
      continue
    }
    if (trimmed.startsWith(tildeFence)) {
      openFence = openFence === '~' ? null : openFence === null ? '~' : openFence
    }
  }
  return openFence !== null
}

/**
 * Split a user message text part when it is either:
 * 1. Standalone valid JSON object/array, or
 * 2. Prose lines followed by a newline and a trailing valid JSON object/array.
 *
 * Returns `null` for everything else (including fenced code blocks and JSON primitives).
 */
export function splitUserMessageJson(text: string) {
  const trimmed = text.trim()
  if (!trimmed || trimmed.length > MAX_STRUCTURED_JSON_CHARS) return null
  const lastChar = trimmed.at(-1)
  if (lastChar !== '}' && lastChar !== ']') return null

  const standalone = parseStructuredJsonObjectOrArray(trimmed)
  if (standalone) {
    const { serialized, summary } = summarizeStructuredJson(standalone, trimmed)
    const result: SplitUserMessageJsonResult = {
      preamble: '',
      rawJson: trimmed,
      parsed: standalone,
      serialized,
      summary,
    }
    return result
  }

  const lines = trimmed.split('\n')
  if (lines.length < MIN_PREAMBLE_AND_JSON_LINES) return null

  let candidatesTried = 0
  for (let lineIndex = 1; lineIndex < lines.length; lineIndex += 1) {
    const candidateLead = lines[lineIndex]?.trimStart() ?? ''
    if (!candidateLead.startsWith('{') && !candidateLead.startsWith('[')) continue
    if (candidatesTried >= MAX_SPLIT_CANDIDATES) break
    candidatesTried += 1
    if (isLineInsideFence(lines, lineIndex)) continue

    const rawJson = lines.slice(lineIndex).join('\n').trim()
    const parsed = parseStructuredJsonObjectOrArray(rawJson)
    if (!parsed) continue

    const preamble = lines.slice(0, lineIndex).join('\n').trimEnd()
    const { serialized, summary } = summarizeStructuredJson(parsed, rawJson)
    const result: SplitUserMessageJsonResult = {
      preamble,
      rawJson,
      parsed,
      serialized,
      summary,
    }
    return result
  }

  return null
}
