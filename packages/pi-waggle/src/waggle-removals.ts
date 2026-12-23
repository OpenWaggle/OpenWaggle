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

/**
 * Two lists of entries of one scope, the caller's own file's and the other side's, with each id
 * left in one of them (ADR 0103): the entry with the greater `updatedAt` stays, and a tie stays
 * in `own`. Both sides apply the rule, so an edit in either app reaches the other whichever file
 * held the pair first.
 */
export function piWaggleNewerWins<Entry extends PiWaggleRemovable>(
  own: readonly Entry[],
  other: readonly Entry[],
) {
  const ownById = new Map(own.map((entry) => [entry.id, entry]))
  const otherById = new Map(other.map((entry) => [entry.id, entry]))
  const updatedAtOf = (entries: ReadonlyMap<string, Entry>, id: string) =>
    entries.get(id)?.updatedAt ?? Number.NEGATIVE_INFINITY
  const wins = {
    own: own.filter((entry) => updatedAtOf(otherById, entry.id) <= entry.updatedAt),
    other: other.filter((entry) => updatedAtOf(ownById, entry.id) < entry.updatedAt),
  }
  return wins
}
