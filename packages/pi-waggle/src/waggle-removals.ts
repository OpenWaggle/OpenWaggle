import { isRecord } from './waggle-settings-file.js'

/** The list in a `waggle.json`'s `sequential` section that records the pairs the app deleted. */
export const SEQUENTIAL_REMOVED_KEY = 'removed'

/** An entry a removal record can name: a pair or a Lineup, which both carry `updatedAt`. */
export interface PiWaggleRemovable {
  readonly id: string
  readonly updatedAt: number
}

/**
 * The removal records of a `waggle.json` section's `key` list (ADR 0103), by id. OpenWaggle writes
 * one when its Delete reaches an entry that a file it never writes holds. A record is
 * `{ id, fingerprint }`, where the fingerprint is the `updatedAt` the removed entry had; anything
 * else in the list is ignored.
 */
export function piWaggleRemovals(section: unknown, key: string) {
  const list: unknown = isRecord(section) ? section[key] : []
  const records = new Map<string, number>()
  for (const record of Array.isArray(list) ? list : []) {
    const id: unknown = isRecord(record) ? record.id : undefined
    const fingerprint: unknown = isRecord(record) ? record.fingerprint : undefined
    if (typeof id === 'string' && typeof fingerprint === 'number') records.set(id, fingerprint)
  }
  return records
}

/**
 * Whether a record hides `entry`: only while the entry is the one that was removed. The same id
 * with another `updatedAt` is a new or changed entry, and shows.
 */
export function isPiWaggleRemoved(records: ReadonlyMap<string, number>, entry: PiWaggleRemovable) {
  return records.get(entry.id) === entry.updatedAt
}
