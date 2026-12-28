import type { SessionId } from '@shared/types/brand'
import { create } from 'zustand'

interface PendingTitle {
  readonly title: string
  /** Which rename set it: an earlier rename that ends never takes a later one's title away. */
  readonly token: number
}

interface HivePendingTitlesState {
  readonly titles: ReadonlyMap<string, PendingTitle>
}

/**
 * Titles renamed from Hive rows that the Hive tree has not read back yet. The rows show them from
 * the click; the tree query keeps what the Host last answered, so a read that lands before the
 * Host commits cannot bring the old title back.
 */
export const useHivePendingTitlesStore = create<HivePendingTitlesState>(() => ({
  titles: new Map(),
}))

let nextToken = 0

/** Shows `title` on the Session's Hive rows. Returns the function that stops showing it. */
export function showPendingHiveTitle(sessionId: SessionId, title: string) {
  nextToken += 1
  const token = nextToken
  const key = String(sessionId)
  useHivePendingTitlesStore.setState(({ titles }) => ({
    titles: new Map(titles).set(key, { title, token }),
  }))
  return () =>
    useHivePendingTitlesStore.setState(({ titles }) => {
      if (titles.get(key)?.token !== token) return {}
      const next = new Map(titles)
      next.delete(key)
      return { titles: next }
    })
}
