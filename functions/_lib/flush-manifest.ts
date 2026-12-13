/**
 * The flush manifest: the exact set of entries a flush is about to publish, written to KV
 * before the batch goes to PostHog and deleted only once every entry of the set is deleted or
 * tombstoned. A flush that finds a manifest finishes it before selecting anything new.
 */
import { usageStatisticsEpochDay } from '../../src/shared/usage-statistics/validation'
import { flushedKey, parseBufferEntry } from './buffer-entry'
import type { KeyValueStore } from './cloudflare'
import { EndpointError } from './exception-report'
import { inKvBatches, MAX_SELECTED_ENTRIES } from './flush-budget'
import { type FlushGroup, groupExpiration, sameGroup } from './flush-periods'
import { keyGroup, type ReadEntry } from './flush-selection'
import { isRecord, parseJsonText } from './http'

export const FLUSH_MANIFEST_KEY = 'flush-manifest:v1'
const MANIFEST_VERSION = 1

/** The set of a day's buffer entries, or of a week's or month's period entries. */
export interface FlushManifest {
  readonly group: FlushGroup
  readonly keys: readonly string[]
}

/** The group every key belongs to, starting on `day`, or `undefined` when they differ. */
function manifestGroup(value: unknown, day: string) {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_SELECTED_ENTRIES) {
    return undefined
  }
  const items: readonly unknown[] = value
  const keys = items.filter((key) => typeof key === 'string')
  const [first] = keys
  const group = first === undefined ? undefined : keyGroup(first)
  if (group === undefined || group.start !== day || keys.length !== items.length) return undefined
  const same = keys.every((key) => {
    const other = keyGroup(key)
    return other !== undefined && sameGroup(other, group)
  })
  return same ? { group, keys } : undefined
}

/** The pending manifest, if any. An unreadable one stops the flush rather than being guessed. */
export async function readFlushManifest(store: KeyValueStore) {
  const text = await store.get(FLUSH_MANIFEST_KEY)
  if (text === null) return undefined
  const parsed = parseJsonText(text)
  const value = parsed.ok && isRecord(parsed.value) ? parsed.value : {}
  const { v, day, keys } = value
  const validDay = typeof day === 'string' && usageStatisticsEpochDay(day) !== undefined
  const manifest = v === MANIFEST_VERSION && validDay ? manifestGroup(keys, day) : undefined
  if (manifest === undefined) {
    throw new EndpointError(`${FLUSH_MANIFEST_KEY} in STATS_KV is unreadable`)
  }
  return manifest satisfies FlushManifest
}

/** Records the set about to be published, expiring with its entries. */
export async function writeFlushManifest(store: KeyValueStore, manifest: FlushManifest) {
  try {
    await store.put(
      FLUSH_MANIFEST_KEY,
      JSON.stringify({ v: MANIFEST_VERSION, day: manifest.group.start, keys: manifest.keys }),
      { expiration: groupExpiration(manifest.group) },
    )
    return true
  } catch {
    return false
  }
}

/**
 * The entries of a manifest as they are now. `complete` holds only when every entry is still
 * there, untouched: an entry is deleted or tombstoned only after PostHog accepted its batch, so
 * any missing or tombstoned entry means the batch was accepted, and only retiring is left.
 */
export async function readManifestEntries(store: KeyValueStore, manifest: FlushManifest) {
  const reads = await inKvBatches(manifest.keys, async (key) => ({
    key,
    text: await store.get(key),
    tombstone: await store.get(flushedKey(key)),
  }))
  const entries: ReadEntry[] = []
  for (const { key, text, tombstone } of reads) {
    const entry =
      text === null || tombstone !== null ? undefined : parseBufferEntry(text, manifest.group.start)
    if (entry !== undefined) entries.push({ key, entry })
  }
  const present = reads.filter(({ text }) => text !== null).map(({ key }) => key)
  return { entries, present, complete: entries.length === manifest.keys.length }
}
