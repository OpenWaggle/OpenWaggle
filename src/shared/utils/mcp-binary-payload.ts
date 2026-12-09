import type { UncheckedFields } from '../types/unchecked-fields'
import { isObjectValue } from './object-shape'

/**
 * Removes binary payloads from MCP results before they become model-visible or draft text.
 *
 * MCP servers return screenshots, audio, and embedded resource blobs as base64 strings. Base64
 * tokenizes at roughly 1.6 characters per token, so a single screenshot serialized as text can
 * cost hundreds of thousands of tokens and overflow the context window in one tool step. Every
 * payload is replaced by a short marker; supported images are handed to `onImage` so the caller
 * can forward them as native image content instead.
 */
export interface McpBinaryImage {
  readonly data: string
  readonly mimeType: string
}

export interface McpBinaryPayloadOptions {
  /**
   * Receives each distinct supported image in encounter order. Return the 1-based image number
   * it was attached as, or `null` when it was not attached (for example, a caller limit).
   */
  readonly onImage?: (image: McpBinaryImage) => number | null
}

const BASE64_PAYLOAD_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/
const BASE64URL_PAYLOAD_PATTERN = /^[A-Za-z0-9_-]+={0,2}$/
const BASE64_WHITESPACE_PATTERN = /\s+/g
const BASE64_LINE_BREAK_PATTERN = /\r?\n/g
const DATA_URI_SCHEME_PATTERN = /data:/gi
const DATA_URI_MARKER_PATTERN = /;base64,/i
const BASE64_FLAG = 'base64'
const MAX_DATA_URI_PADDING = 2
const MIN_WRAPPED_LINE_CHARACTERS = 16
const BASE64_QUANTUM = 4
const UPPERCASE_PATTERN = /[A-Z]/
const LOWERCASE_PATTERN = /[a-z]/
const DIGIT_PATTERN = /[0-9]/
/**
 * A string this long made only of base64 characters, with a length base64 can produce, is binary
 * data rather than prose or an identifier. Requiring mixed case plus digits keeps long single-case
 * sequences (DNA, hex dumps) from being mistaken for base64.
 */
const MIN_OPAQUE_BASE64_CHARACTERS = 4_096

/** Mirrors Pi's `normalizeSupportedImageMimeType`; providers reject any other inline format. */
export function normalizeMcpImageMimeType(mimeType: string) {
  const base = mimeType.split(';')[0]?.trim().toLowerCase() ?? ''
  if (base === 'image/png' || base === 'image/gif' || base === 'image/webp') return base
  if (base === 'image/jpeg' || base === 'image/jpg') return 'image/jpeg'
  return null
}

function omittedMarker(kind: string, characters: number) {
  return `[${kind} data omitted: ${String(characters)} base64 characters]`
}

function isOpaqueBase64(value: string) {
  if (value.length < MIN_OPAQUE_BASE64_CHARACTERS) return false
  const payload = value.replace(BASE64_LINE_BREAK_PATTERN, '')
  return (
    // Padding is often stripped, but no base64 encoding ends one character into a quantum.
    payload.length % BASE64_QUANTUM !== 1 &&
    (BASE64_PAYLOAD_PATTERN.test(payload) || BASE64URL_PAYLOAD_PATTERN.test(payload)) &&
    UPPERCASE_PATTERN.test(payload) &&
    LOWERCASE_PATTERN.test(payload) &&
    DIGIT_PATTERN.test(payload)
  )
}

/*
 * Data URIs are parsed by hand, in linear time. A regular expression that repeats a group per
 * wrapped line or parameter overflows V8's regular expression stack past about 5 MiB of payload
 * on Electron's Node, though not on Bun (#604). The parse only matches runs of one character
 * class in place (sticky), which V8 matches in a loop at any length.
 */
const LETTER_RUN = /[A-Za-z]*/y
const SUBTYPE_RUN = /[A-Za-z0-9.+-]*/y
const PARAMETER_RUN = /[A-Za-z0-9=.-]*/y
const PAYLOAD_RUN = /[A-Za-z0-9+/_-]*/y
const PADDING_RUN = /=*/y

/** Where the run of `run`'s characters that starts at `start` ends. */
function endOfRun(value: string, start: number, run: RegExp) {
  run.lastIndex = start
  return start + (run.exec(value)?.[0].length ?? 0)
}

/** Where the line break at `index` ends (`\n` or `\r\n`), or -1 when there is none. */
function endOfLineBreak(value: string, index: number) {
  if (value.startsWith('\n', index)) return index + '\n'.length
  return value.startsWith('\r\n', index) ? index + '\r\n'.length : -1
}

/**
 * The header of a base64 data URI that starts at `start` (`data:type/subtype`, any `;parameter`,
 * then `;base64,`, case-insensitively): its MIME type and where the payload starts, or null.
 */
function dataUriHeader(value: string, start: number) {
  if (value.slice(start, start + 'data:'.length).toLowerCase() !== 'data:') return null
  const typeStart = start + 'data:'.length
  const typeEnd = endOfRun(value, typeStart, LETTER_RUN)
  if (typeEnd === typeStart || value[typeEnd] !== '/') return null
  const subtypeEnd = endOfRun(value, typeEnd + 1, SUBTYPE_RUN)
  if (subtypeEnd === typeEnd + 1) return null
  let index = subtypeEnd
  while (value[index] === ';') {
    const parameterEnd = endOfRun(value, index + 1, PARAMETER_RUN)
    if (parameterEnd === index + 1) return null
    const parameter = value.slice(index + 1, parameterEnd)
    if (value[parameterEnd] === ',' && parameter.toLowerCase() === BASE64_FLAG) {
      return { mimeType: value.slice(typeStart, subtypeEnd), payloadStart: parameterEnd + 1 }
    }
    index = parameterEnd
  }
  return null
}

/**
 * Whether the wrapped line of payload characters ending at `end` ends the payload's lines: up to
 * two padding characters, then a line break or the end of the text.
 */
function endsWrappedLine(value: string, end: number) {
  const padding = endOfRun(value, end, PADDING_RUN) - end
  if (padding > MAX_DATA_URI_PADDING) return false
  return end + padding === value.length || endOfLineBreak(value, end + padding) !== -1
}

/** Where the wrapped payload line after the payload ending at `end` ends, or -1 when none. */
function wrappedLineEnd(value: string, end: number) {
  const lineStart = endOfLineBreak(value, end)
  if (lineStart === -1) return -1
  const lineEnd = endOfRun(value, lineStart, PAYLOAD_RUN)
  return lineEnd - lineStart >= MIN_WRAPPED_LINE_CHARACTERS && endsWrappedLine(value, lineEnd)
    ? lineEnd
    : -1
}

/**
 * Where a base64 data URI's payload that starts at `start` ends. The payload stops at the first
 * character outside the base64 and base64url alphabets, so prose after a URI survives. A wrapped
 * payload continues only onto lines that are entirely base64 and at least 16 characters long, so a
 * following line of prose is kept too. Up to two padding characters end it.
 */
function dataUriPayloadEnd(value: string, start: number) {
  let end = endOfRun(value, start, PAYLOAD_RUN)
  if (end === start) return -1
  let next = wrappedLineEnd(value, end)
  while (next !== -1) {
    end = next
    next = wrappedLineEnd(value, end)
  }
  let padding = 0
  while (padding < MAX_DATA_URI_PADDING && value[end] === '=') {
    end += 1
    padding += 1
  }
  return end
}

function replaceDataUris(value: string) {
  let replaced = ''
  let copiedUpTo = 0
  DATA_URI_SCHEME_PATTERN.lastIndex = 0
  for (
    let scheme = DATA_URI_SCHEME_PATTERN.exec(value);
    scheme !== null;
    scheme = DATA_URI_SCHEME_PATTERN.exec(value)
  ) {
    const header = dataUriHeader(value, scheme.index)
    const end = header ? dataUriPayloadEnd(value, header.payloadStart) : -1
    if (!header || end === -1) continue
    replaced += `${value.slice(copiedUpTo, scheme.index)}[${header.mimeType.toLowerCase()} data URI omitted: ${String(end - scheme.index)} characters]`
    copiedUpTo = end
    DATA_URI_SCHEME_PATTERN.lastIndex = end
  }
  return copiedUpTo === 0 ? value : `${replaced}${value.slice(copiedUpTo)}`
}

function replaceStringPayloads(value: string) {
  if (isOpaqueBase64(value)) return omittedMarker('base64', value.length)
  if (!DATA_URI_MARKER_PATTERN.test(value)) return value
  return replaceDataUris(value)
}

interface ImageState {
  readonly numbers: Map<string, number | null>
  readonly onImage: McpBinaryPayloadOptions['onImage']
}

/** Some servers send a data URI instead of bare base64; its MIME type then wins. */
function imagePayload(data: string, mimeType: unknown) {
  const dataUri = dataUriHeader(data, 0)
  const declaredMimeType = dataUri?.mimeType ?? (typeof mimeType === 'string' ? mimeType : null)
  return {
    mimeType: declaredMimeType ? normalizeMcpImageMimeType(declaredMimeType) : null,
    payload: (dataUri ? data.slice(dataUri.payloadStart) : data).replace(
      BASE64_WHITESPACE_PATTERN,
      '',
    ),
  }
}

function imageMarker(data: string, mimeType: unknown, state: ImageState) {
  const { mimeType: normalizedMimeType, payload } = imagePayload(data, mimeType)
  if (payload.length === 0 || !BASE64_PAYLOAD_PATTERN.test(payload)) {
    return `[image data omitted: ${String(data.length)} characters]`
  }
  if (!normalizedMimeType) return omittedMarker('image', data.length)
  if (!state.numbers.has(payload)) {
    state.numbers.set(
      payload,
      state.onImage?.({ data: payload, mimeType: normalizedMimeType }) ?? null,
    )
  }
  const number = state.numbers.get(payload)
  return typeof number === 'number'
    ? `[image #${String(number)}: ${normalizedMimeType}]`
    : omittedMarker('image', data.length)
}

/** The MCP content block fields that carry binary data (image, audio, resource blob). */
interface McpContentBlock {
  readonly type: 'image' | 'audio'
  readonly data: string
  readonly mimeType: string
  readonly uri: string
}

function replacePayloads(value: unknown, state: ImageState): unknown {
  if (typeof value === 'string') return replaceStringPayloads(value)
  if (Array.isArray(value)) return value.map((item) => replacePayloads(item, state))
  if (!isObjectValue(value)) return value

  const block: UncheckedFields<McpContentBlock> = value
  if (block.type === 'image' && typeof block.data === 'string') {
    const { mimeType } = imagePayload(block.data, block.mimeType)
    return {
      ...value,
      data: imageMarker(block.data, block.mimeType, state),
      ...(mimeType ? { mimeType } : {}),
    }
  }
  if (block.type === 'audio' && typeof block.data === 'string') {
    return { ...value, data: omittedMarker('audio', block.data.length) }
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) =>
      key === 'blob' && typeof entry === 'string' && typeof block.uri === 'string'
        ? [key, omittedMarker('resource blob', entry.length)]
        : [key, replacePayloads(entry, state)],
    ),
  )
}

export function replaceMcpBinaryPayloads(value: unknown, options: McpBinaryPayloadOptions = {}) {
  return replacePayloads(value, { numbers: new Map(), onImage: options.onImage })
}
