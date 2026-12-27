import type { ChangeRequestFailure } from '@shared/types/change-request-driver'
import { utf8ByteLength } from '@shared/utils/utf8-byte-length'
import { clipped, redactedHostText } from '../source-control-tool-redaction'
import type {
  PullRequestToolAnswer,
  PullRequestToolCall,
  PullRequestToolOutput,
} from './pull-request-tool-context'

/*
 * The pull request tools' results: compact JSON, at most 32 KB, as the hive tool's are
 * (sessions-tool-result.ts). Each section is cut to its share first and says how to ask for the
 * rest; a result still too large is saved whole to the Session scratch directory.
 */

export const PULL_REQUEST_RESULT_LIMIT_BYTES = 32 * 1024
/** Room kept for the cut note and the JSON around the sections. */
const ENVELOPE_BYTES = 2_048
/** Room for the note a cut text ends or starts with. */
const NOTE_BYTES = 64
const HALVES = 2
/**
 * The members of an answer that hold its host's or a failure's words, at any depth: a section's or
 * a partial update's `error`, a check's `detail`, a write's `notice`. These four names are reserved
 * for host text in a tool answer: a content member (a body, a commit's headline) must never take
 * one, since it would be cut and redacted. pull-request-tools-host-text.unit.test.ts walks the
 * answers of successful calls and fails when one does.
 */
const HOST_TEXT_MEMBERS = new Set(['error', 'detail', 'notice', 'message'])

/** The bytes the sections of one result may share. */
export const PULL_REQUEST_SECTIONS_BYTES = PULL_REQUEST_RESULT_LIMIT_BYTES - ENVELOPE_BYTES

export function jsonBytes(value: unknown) {
  return utf8ByteLength(JSON.stringify(value) ?? 'null')
}

export { clipped }

/** The most leading characters of `text` whose JSON string fits `budget` bytes. */
function charactersWithin(text: string, budget: number, take: (length: number) => string) {
  let low = 0
  let high = text.length
  while (low < high) {
    const middle = Math.ceil((low + high) / HALVES)
    if (jsonBytes(take(middle)) <= budget) low = middle
    else high = middle - 1
  }
  return low
}

/** `text` cut so its JSON string fits `budget` bytes, saying how much was cut. */
export function clippedToBytes(text: string, budget: number) {
  if (jsonBytes(text) <= budget) return text
  return clipped(
    text,
    charactersWithin(text, budget - NOTE_BYTES, (length) => text.slice(0, length)),
  )
}

/** The end of `text` within `budget` bytes of JSON, for a log whose tail is what matters. */
export function clippedTail(text: string, budget: number) {
  if (jsonBytes(text) <= budget) return text
  const length = charactersWithin(text, budget - NOTE_BYTES, (kept) =>
    text.slice(text.length - kept),
  )
  return `[${String(text.length - length)} earlier characters cut] ...${text.slice(text.length - length)}`
}

/** The leading items whose JSON fits `budget` bytes, and how many were left out. */
export function fitted<T>(items: readonly T[], budget: number) {
  const kept: T[] = []
  let used = 0
  for (const item of items) {
    const size = jsonBytes(item) + 1
    if (used + size > budget && kept.length > 0) break
    kept.push(item)
    used += size
  }
  return { kept, omitted: items.length - kept.length }
}

export function failed(code: ChangeRequestFailure['code'], message: string) {
  const failure: ChangeRequestFailure = { ok: false, code, message }
  return failure
}

export function answered(value: object) {
  const answer: PullRequestToolAnswer = { ok: true, value }
  return answer
}

/** The start of a result too large for the model, whose JSON string fits the sections' bytes. */
function preview(text: string) {
  return text.slice(
    0,
    charactersWithin(text, PULL_REQUEST_SECTIONS_BYTES, (length) => text.slice(0, length)),
  )
}

/**
 * The request and provider an answer names (`request`, `provider`), which a cut result keeps: the
 * window's tool label reads them from the details.
 */
function namedRequest(value: object) {
  const named: { request?: string; provider?: string } = {}
  const request: unknown = Reflect.get(value, 'request')
  const provider: unknown = Reflect.get(value, 'provider')
  if (typeof request === 'string') named.request = request
  if (typeof provider === 'string') named.provider = provider
  return named
}

/** `value` with each host text member (`HOST_TEXT_MEMBERS`) redacted and cut. */
function guarded(value: unknown, member: string): unknown {
  if (typeof value === 'string') {
    return HOST_TEXT_MEMBERS.has(member) ? redactedHostText(value) : value
  }
  if (Array.isArray(value)) return value.map((item) => guarded(item, ''))
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, guarded(item, key)]))
}

/**
 * The model-facing output of an answer. Every text of the host or of a failure it holds, a
 * failure's message and a success's errors, reasons and notices alike, goes out without
 * credentials and cut, for every tool and provider.
 */
export async function toolOutput(call: PullRequestToolCall, answer: PullRequestToolAnswer) {
  if (!answer.ok) {
    const message = redactedHostText(answer.message)
    const output: PullRequestToolOutput = {
      text: message,
      details: { ...answer, message },
      isError: true,
    }
    return output
  }
  const value = guarded(answer.value, '')
  const text = JSON.stringify(value) ?? 'null'
  const bytes = utf8ByteLength(text)
  if (bytes <= PULL_REQUEST_RESULT_LIMIT_BYTES) {
    const output: PullRequestToolOutput = { text, details: value, isError: false }
    return output
  }
  const fullResult = await call.backend.saveFullResult(text, call.scratchDirectory, call.toolCallId)
  const truncated = {
    bytes,
    limitBytes: PULL_REQUEST_RESULT_LIMIT_BYTES,
    ...(fullResult === undefined ? {} : { fullResult }),
    next: 'Ask for fewer sections, a narrower one (path, checkIds, a smaller limit) or read fullResult.',
  }
  const named = namedRequest(answer.value)
  const output: PullRequestToolOutput = {
    text: JSON.stringify({ ...named, truncated, preview: preview(text) }),
    details: { ...named, truncated },
    isError: false,
  }
  return output
}
