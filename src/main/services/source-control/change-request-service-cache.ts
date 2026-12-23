import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import { redactSensitiveText } from '@shared/utils/redact'

/*
 * The change-request service's read cache. Every entry belongs to a scope (one request, one
 * repository, or one host's list): a write drops the scopes it touched, which removes their
 * entries, settled or still in flight. A read that started before the drop can then neither
 * answer a later caller nor store its answer. A section is bounded by entries and by bytes, least
 * recently read first, and an answer past its TTL is dropped rather than kept until a write.
 */

export interface ChangeRequestReadCacheOptions {
  /** How long a settled answer is served without asking the driver again. */
  readonly ttlMs: number
  /** The most entries one section keeps; the least recently read goes first. */
  readonly maxEntries: number
  /** The most bytes of answers one section keeps; the least recently read goes first. */
  readonly maxBytes: number
  readonly now: () => number
}

export interface ChangeRequestReadOptions {
  /** Skip a settled answer. A read still in flight is shared: it has not answered yet. */
  readonly fresh?: boolean
}

/**
 * A cheap version of an answer, such as a head commit with an update time, when the section has
 * one. Two answers with the same version count as the same; without one, their serialized
 * fingerprints are compared.
 */
export type ChangeRequestValueVersion<T> = (value: T) => string | null

interface SettledRead<T> {
  readonly at: number
  readonly outcome: ChangeRequestOutcome<T>
  readonly bytes: number
}

interface CacheEntry<T> {
  readonly scope: string
  pending: Promise<ChangeRequestOutcome<T>> | null
  settled: SettledRead<T> | null
}

interface ReadRequest<T> {
  readonly key: string
  readonly scope: string
  readonly options: ChangeRequestReadOptions
  readonly load: () => Promise<ChangeRequestOutcome<T>>
  /** Called when a new answer differs from the one it replaces. */
  readonly onChanged: () => void
}

/** JavaScript strings hold UTF-16 code units. */
const BYTES_PER_CODE_UNIT = 2
/** No single answer may take more than this share of a section. */
const MAX_ENTRY_SHARE = 0.25

/** A driver call that throws anyway becomes a failure, so the service never rejects. */
export async function settledOutcome<T>(load: () => Promise<ChangeRequestOutcome<T>>) {
  try {
    return await load()
  } catch (error) {
    // A driver's own error text may quote a request it sent, token included.
    const failure: ChangeRequestOutcome<T> = {
      ok: false,
      code: 'unknown',
      message: redactSensitiveText(error instanceof Error ? error.message : String(error)),
    }
    return failure
  }
}

const FNV_OFFSET_BASIS = 0x811c9dc5
const FNV_PRIME = 0x01000193
const HEX_RADIX = 16

/** A 32-bit FNV-1a hash with the length: enough to tell two answers of one key apart. */
function fingerprintOf(serialized: string) {
  let hash = FNV_OFFSET_BASIS
  for (let index = 0; index < serialized.length; index += 1) {
    hash ^= serialized.charCodeAt(index)
    hash = Math.imul(hash, FNV_PRIME)
  }
  return `${serialized.length}:${(hash >>> 0).toString(HEX_RADIX)}`
}

/** One section's cache (for example every request's detail), typed by what it holds. */
export function createChangeRequestReadCache<T>(
  options: ChangeRequestReadCacheOptions,
  versionOf: ChangeRequestValueVersion<T> | null = null,
) {
  const entries = new Map<string, CacheEntry<T>>()
  /** What each key last answered, to tell a changed answer after its entry was dropped. */
  const lastAnswers = new Map<string, string>()
  let bytes = 0

  function remove(key: string) {
    const entry = entries.get(key)
    if (entry === undefined) return
    bytes -= entry.settled?.bytes ?? 0
    entries.delete(key)
  }

  function evict() {
    while (entries.size > options.maxEntries || bytes > options.maxBytes) {
      const oldest = entries.keys().next()
      if (oldest.done) break
      remove(oldest.value)
    }
  }

  function touch(key: string, entry: CacheEntry<T>) {
    entries.delete(key)
    entries.set(key, entry)
  }

  function isCurrent(settled: SettledRead<T> | null) {
    return settled !== null && options.now() - settled.at < options.ttlMs
  }

  /** Drops every settled answer past its TTL; reads in flight stay. */
  function dropExpired() {
    for (const [key, entry] of entries) {
      if (entry.pending === null && !isCurrent(entry.settled)) remove(key)
    }
  }

  /** Remembers what `key` answered; true when it differs from what it answered before. */
  function recordAnswer(key: string, value: T, serialized: string) {
    const version = versionOf?.(value) ?? null
    const answer = version === null ? `#${fingerprintOf(serialized)}` : `v${version}`
    const previous = lastAnswers.get(key)
    lastAnswers.delete(key)
    lastAnswers.set(key, answer)
    while (lastAnswers.size > options.maxEntries) {
      const oldest = lastAnswers.keys().next()
      if (oldest.done) break
      lastAnswers.delete(oldest.value)
    }
    return previous !== undefined && previous !== answer
  }

  function store(key: string, entry: CacheEntry<T>, outcome: ChangeRequestOutcome<T>) {
    entry.pending = null
    if (!outcome.ok) {
      // A failure is not kept; an earlier answer still serves until its TTL passes.
      if (!isCurrent(entry.settled)) remove(key)
      return false
    }
    const serialized = JSON.stringify(outcome.value) ?? ''
    const size = serialized.length * BYTES_PER_CODE_UNIT
    const changed = recordAnswer(key, outcome.value, serialized)
    bytes -= entry.settled?.bytes ?? 0
    if (size > options.maxBytes * MAX_ENTRY_SHARE) {
      entry.settled = null
      entries.delete(key)
      return changed
    }
    entry.settled = { at: options.now(), outcome, bytes: size }
    bytes += size
    touch(key, entry)
    dropExpired()
    evict()
    return changed
  }

  function read(request: ReadRequest<T>) {
    const current = entries.get(request.key)
    if (current?.pending) return current.pending
    if (current && !request.options.fresh && isCurrent(current.settled) && current.settled) {
      touch(request.key, current)
      return Promise.resolve(current.settled.outcome)
    }
    // A fresh read keeps serving the current answer to nobody else; an expired one goes now.
    const reusable = current && isCurrent(current.settled) ? current : null
    if (current && reusable === null) remove(request.key)
    const entry: CacheEntry<T> = reusable ?? {
      scope: request.scope,
      pending: null,
      settled: null,
    }
    const pending = settledOutcome(request.load).then((outcome) => {
      if (entries.get(request.key) !== entry) return outcome
      if (store(request.key, entry, outcome)) request.onChanged()
      return outcome
    })
    entry.pending = pending
    if (!entries.has(request.key)) entries.set(request.key, entry)
    touch(request.key, entry)
    return pending
  }

  /** Drop every entry whose scope matches, including reads still in flight. */
  function drop(matches: (scope: string) => boolean) {
    for (const [key, entry] of entries) {
      if (matches(entry.scope)) remove(key)
    }
  }

  return { read, drop, size: () => entries.size, bytes: () => bytes }
}

export type ChangeRequestReadCache<T> = ReturnType<typeof createChangeRequestReadCache<T>>
