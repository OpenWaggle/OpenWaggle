import {
  INLINE_VISUALIZATION_PROTOCOL,
  MAX_INLINE_VISUALIZATION_PATH_LENGTH,
} from '../constants/inline-visualization'
import { Schema } from '../schema'
import type { InlineVisualizationReference } from '../types/inline-visualization'

export const VISUALIZE_REFERENCE_START = '\uE200visualize\uE202'
export const VISUALIZE_REFERENCE_END = '\uE201'
// The delimiter-free form the visible skill template teaches: the bare reference
// must open a line (only whitespace before it) and fill that line, so ordinary
// prose mentioning it never mounts a frame.
const BARE_REFERENCE_PREFIX = 'visualize{'
const BARE_REFERENCE_PATTERN = /^visualize(\{.*\})$/
const MAX_VISUALIZATION_TITLE_LENGTH = 250

export function isAbsoluteVisualizationPath(value: string) {
  return (
    value.startsWith('/') ||
    /^[A-Za-z]:[\\/]/.test(value) ||
    /^\\\\[^\\]+\\[^\\]+/.test(value) ||
    /^\/\/[^/]+\/[^/]+/.test(value)
  )
}

function isValidVisualizationPath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_INLINE_VISUALIZATION_PATH_LENGTH &&
    !value.includes('\0') &&
    isAbsoluteVisualizationPath(value)
  )
}

function isValidVisualizationTitle(value: string) {
  return value.trim().length > 0 && value.length <= MAX_VISUALIZATION_TITLE_LENGTH
}

/** A reference names exactly these keys; any other key makes it ordinary text. */
const referenceJsonSchema: Schema.Codec<InlineVisualizationReference, string> =
  Schema.fromJsonString(
    Schema.Struct({
      path: Schema.String.pipe(Schema.check(Schema.makeFilter(isValidVisualizationPath))),
      title: Schema.optionalKey(
        Schema.String.pipe(Schema.check(Schema.makeFilter(isValidVisualizationTitle))),
      ),
      mode: Schema.optionalKey(Schema.Literal('wide')),
    }),
  )
const decodeReferenceJson = Schema.decodeUnknownOption(referenceJsonSchema, {
  onExcessProperty: 'error',
})

export function parseInlineVisualizationReference(value: string) {
  const reference = decodeReferenceJson(value)
  const result: InlineVisualizationReference | null =
    reference._tag === 'Some' ? reference.value : null
  return result
}

export interface InlineVisualizationReferenceMatch {
  readonly start: number
  readonly end: number
  readonly reference: InlineVisualizationReference
}

export type NextVisualizationReferenceMatch =
  | ({ readonly kind: 'complete' } & InlineVisualizationReferenceMatch)
  | { readonly kind: 'unterminated'; readonly start: number }

function findNextDelimitedReferenceMatch(text: string, from: number) {
  let offset = from
  while (offset < text.length) {
    const start = text.indexOf(VISUALIZE_REFERENCE_START, offset)
    if (start === -1) return null
    const payloadStart = start + VISUALIZE_REFERENCE_START.length
    const end = text.indexOf(VISUALIZE_REFERENCE_END, payloadStart)
    if (end === -1) {
      const match: NextVisualizationReferenceMatch | null = { kind: 'unterminated', start }
      return match
    }
    const reference = parseInlineVisualizationReference(text.slice(payloadStart, end))
    if (reference) {
      const match: NextVisualizationReferenceMatch | null = {
        kind: 'complete',
        start,
        end: end + VISUALIZE_REFERENCE_END.length,
        reference,
      }
      return match
    }
    offset = end + VISUALIZE_REFERENCE_END.length
  }
  return null
}

function findNextBareReferenceMatch(text: string, from: number) {
  let searchFrom = from
  while (searchFrom < text.length) {
    const candidate = text.indexOf(BARE_REFERENCE_PREFIX, searchFrom)
    if (candidate === -1) return null
    let lineStart = candidate
    while (lineStart > 0 && (text[lineStart - 1] === ' ' || text[lineStart - 1] === '\t')) {
      lineStart -= 1
    }
    if (lineStart === 0 || text[lineStart - 1] === '\n') {
      const lineEnd = text.indexOf('\n', candidate)
      const end = lineEnd === -1 ? text.length : lineEnd
      const payload = BARE_REFERENCE_PATTERN.exec(text.slice(lineStart, end).trim())?.[1]
      const reference = payload ? parseInlineVisualizationReference(payload) : null
      if (reference) {
        const match: InlineVisualizationReferenceMatch | null = { start: lineStart, end, reference }
        return match
      }
    }
    searchFrom = candidate + 1
  }
  return null
}

export function findNextVisualizationReferenceMatch(text: string, from: number) {
  const delimited = findNextDelimitedReferenceMatch(text, from)
  const bare = findNextBareReferenceMatch(text, from)
  if (!delimited) {
    const match: NextVisualizationReferenceMatch | null = bare
      ? { kind: 'complete', ...bare }
      : null
    return match
  }
  if (delimited.kind === 'unterminated') {
    const match: NextVisualizationReferenceMatch | null =
      !bare || bare.start >= delimited.start ? delimited : { kind: 'complete', ...bare }
    return match
  }
  if (!bare) {
    const match: NextVisualizationReferenceMatch | null = delimited
    return match
  }
  const match: NextVisualizationReferenceMatch | null =
    bare.start < delimited.start ? { kind: 'complete', ...bare } : delimited
  return match
}

export function containsInlineVisualizationReference(text: string) {
  if (text.includes(VISUALIZE_REFERENCE_START)) return true
  const textParts = readContentTextParts(text)
  if (textParts) return textParts.some((part) => findNextBareReferenceMatch(part, 0) !== null)
  return findNextBareReferenceMatch(text, 0) !== null
}

/**
 * Ownership checks run over serialized content JSON ({parts:[...]}); the bare form's
 * own-line rule must apply to the decoded message text, not the escaped serialization.
 */
const decodeContentParts = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ parts: Schema.Array(Schema.Unknown) })),
)
const isTextPart = Schema.is(Schema.Struct({ type: Schema.Literal('text'), text: Schema.String }))

function readContentTextParts(text: string) {
  const content = decodeContentParts(text)
  if (content._tag === 'None') return null
  const result: string[] | null = content.value.parts.flatMap((part) =>
    isTextPart(part) ? [part.text] : [],
  )
  return result
}

/** Withholds a trailing, not-yet-parseable reference while streaming so partial markers or JSON never flash. */
export function withholdUnresolvedVisualizationSuffix(text: string) {
  const maximumSuffixLength = Math.min(text.length, VISUALIZE_REFERENCE_START.length - 1)
  for (let length = maximumSuffixLength; length > 0; length -= 1) {
    if (text.endsWith(VISUALIZE_REFERENCE_START.slice(0, length))) {
      return text.slice(0, -length)
    }
  }
  const lastLineStart = text.lastIndexOf('\n') + 1
  const trailingLine = text.slice(lastLineStart)
  if (trailingLine.trimStart().startsWith(BARE_REFERENCE_PREFIX)) {
    if (!findNextBareReferenceMatch(trailingLine, 0)) return text.slice(0, lastLineStart)
  }
  return text
}

export function extractInlineVisualizationReferences(text: string) {
  const references: InlineVisualizationReference[] = []
  let offset = 0
  while (offset < text.length) {
    const match = findNextVisualizationReferenceMatch(text, offset)
    if (!match) break
    if (match.kind === 'unterminated') {
      // A stray delimited start without an end must not hide later bare references.
      offset = match.start + VISUALIZE_REFERENCE_START.length
      continue
    }
    references.push(match.reference)
    offset = match.end
  }
  return references
}

export function inlineVisualizationFrameUrl(frameId: string) {
  return new URL(
    `${INLINE_VISUALIZATION_PROTOCOL.SCHEME}://${INLINE_VISUALIZATION_PROTOCOL.FRAME_HOST_PREFIX}${frameId}${INLINE_VISUALIZATION_PROTOCOL.DOCUMENT_PATH}`,
  ).toString()
}
