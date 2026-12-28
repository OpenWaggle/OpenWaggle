import {
  type ArchivedItem,
  type ArchivedItemRef,
  archivedItemKey,
} from '@shared/types/archived-items'
import { create } from 'zustand'

/** An Archived item a restore or delete takes out of the archive, before the Host answers. */
export interface LeavingArchivedItem {
  readonly ref: ArchivedItemRef
  /** The item as the list showed it, or null when it was selected without being loaded. */
  readonly item: ArchivedItem | null
  /** The list it was chosen from (`archivedItemsScope`): it matched that list's filter. */
  readonly scope: string
}

interface LeavingEntry extends LeavingArchivedItem {
  /** How many restores or deletes of it are still out. */
  readonly count: number
}

interface ArchivedItemsLeavingState {
  readonly leaving: ReadonlyMap<string, LeavingEntry>
}

/**
 * The Archived items a restore or delete took off the page at the click. The page leaves them out
 * where it draws its rows and counts, not in the query cache, so a read that lands before the Host
 * commits cannot bring them back, and an item the Host refused only has to stop being left out.
 */
export const useArchivedItemsLeavingStore = create<ArchivedItemsLeavingState>(() => ({
  leaving: new Map(),
}))

/** The list a selection or a row belongs to: its filter and sort. */
export function archivedItemsScope(filter: unknown, sort: string) {
  return JSON.stringify([filter, sort])
}

/** Takes the items off the page. Returns the function that puts back those the Host still lists. */
export function beginLeavingArchive(items: readonly LeavingArchivedItem[]) {
  const keys = items.map((item) => archivedItemKey(item.ref))
  useArchivedItemsLeavingStore.setState(({ leaving }) => {
    const next = new Map(leaving)
    for (const item of items) {
      const key = archivedItemKey(item.ref)
      next.set(key, { ...item, count: (next.get(key)?.count ?? 0) + 1 })
    }
    return { leaving: next }
  })
  let ended = false
  return () => {
    if (ended) return
    ended = true
    useArchivedItemsLeavingStore.setState(({ leaving }) => {
      const next = new Map(leaving)
      for (const key of keys) {
        const entry = next.get(key)
        if (!entry) continue
        if (entry.count > 1) next.set(key, { ...entry, count: entry.count - 1 })
        else next.delete(key)
      }
      return { leaving: next }
    })
  }
}
