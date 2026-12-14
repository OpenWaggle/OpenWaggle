/**
 * The totals the Turn picker shows, read from each Turn's stored patch as its rows are, and kept
 * in memory so only a listing's first reading of a patch parses it.
 *
 * A Turn's stored `insertions` and `deletions` were counted by the parser of the build that
 * recorded it, which an older build counted differently (a binary file, a rename, a type change),
 * so they are not read. Nothing is written back: an older build that opens the same database
 * refuses a newer migration, and the columns stay those builds' own. A patch is identified by its
 * Turn and its `created_at`, which every write of a patch sets, in this build and in older ones;
 * an entry for another `created_at` is ignored. The cache lives in the process that owns the
 * database, so two windows listing at once share it, and a quit loses nothing stored.
 */

export interface TurnTotals {
  readonly insertions: number
  readonly deletions: number
}

interface CachedTotals extends TurnTotals {
  readonly createdAt: number
}

/** Sessions whose totals are kept; the least recently listed is dropped past this. */
const MAX_CACHED_SESSIONS = 200

const totalsBySession = new Map<string, Map<string, CachedTotals>>()

function sessionTotals(sessionId: string) {
  const known = totalsBySession.get(sessionId)
  if (known !== undefined) {
    // Map keeps insertion order: moving the Session to the end keeps the oldest first.
    totalsBySession.delete(sessionId)
    totalsBySession.set(sessionId, known)
    return known
  }
  const created = new Map<string, CachedTotals>()
  totalsBySession.set(sessionId, created)
  const oldest = totalsBySession.keys().next().value
  if (totalsBySession.size > MAX_CACHED_SESSIONS && oldest !== undefined) {
    totalsBySession.delete(oldest)
  }
  return created
}

/** The totals kept for this Turn's patch, if they were read from the patch it holds now. */
export function cachedTurnTotals(sessionId: string, turnId: string, createdAt: number) {
  const cached = totalsBySession.get(sessionId)?.get(turnId)
  return cached?.createdAt === createdAt ? cached : undefined
}

export function rememberTurnTotals(
  sessionId: string,
  turnId: string,
  createdAt: number,
  totals: TurnTotals,
) {
  sessionTotals(sessionId).set(turnId, { createdAt, ...totals })
}

/** Drops the totals of removed Turns, or of the whole Session. */
export function forgetTurnTotals(sessionId: string, turnIds?: readonly string[]) {
  if (turnIds === undefined) {
    totalsBySession.delete(sessionId)
    return
  }
  const known = totalsBySession.get(sessionId)
  for (const turnId of turnIds) known?.delete(turnId)
}
