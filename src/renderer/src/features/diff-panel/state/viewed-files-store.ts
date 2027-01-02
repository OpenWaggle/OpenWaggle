import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { mainWindowStorage } from '@/shared/lib/main-window-storage'

export interface LocalViewedEntry {
  readonly patchHash: string
  readonly viewedAt: number
}

export type LocalViewedStatus = 'unviewed' | 'viewed' | 'changed'

interface LocalViewedFilesState {
  readonly entries: Readonly<Record<string, LocalViewedEntry>>
  readonly setViewed: (
    scopeKey: string,
    filePath: string,
    patchHash: string,
    viewed: boolean,
  ) => void
  readonly clearScope: (scopeKey: string) => void
}

const MAX_VIEWED_ENTRIES = 2000
const SCOPE_PATH_SEPARATOR = '::'

export function viewedEntryKey(scopeKey: string, filePath: string) {
  return `${scopeKey}${SCOPE_PATH_SEPARATOR}${filePath}`
}

/**
 * Whether a file is viewed, unviewed, or changed since it was last marked viewed.
 * A patch hash mismatch automatically clears the viewed state and flags `changed`.
 */
export function localViewedStatus(entry: LocalViewedEntry | undefined, currentPatchHash: string) {
  const status: LocalViewedStatus =
    entry === undefined ? 'unviewed' : entry.patchHash === currentPatchHash ? 'viewed' : 'changed'
  return status
}

function pruneEntries(entries: Readonly<Record<string, LocalViewedEntry>>) {
  const keys = Object.keys(entries)
  if (keys.length <= MAX_VIEWED_ENTRIES) return entries
  const sorted = Object.entries(entries).sort((left, right) => right[1].viewedAt - left[1].viewedAt)
  return Object.fromEntries(sorted.slice(0, MAX_VIEWED_ENTRIES))
}

export const useLocalViewedFilesStore = create<LocalViewedFilesState>()(
  persist(
    (set) => ({
      entries: {},
      setViewed: (scopeKey, filePath, patchHash, viewed) =>
        set((state) => {
          const key = viewedEntryKey(scopeKey, filePath)
          if (!viewed) {
            if (!(key in state.entries)) return state
            const { [key]: _removed, ...rest } = state.entries
            return { entries: rest }
          }
          return {
            entries: pruneEntries({
              ...state.entries,
              [key]: { patchHash, viewedAt: Date.now() },
            }),
          }
        }),
      clearScope: (scopeKey) =>
        set((state) => {
          const prefix = `${scopeKey}${SCOPE_PATH_SEPARATOR}`
          const nextEntries = Object.fromEntries(
            Object.entries(state.entries).filter(([key]) => !key.startsWith(prefix)),
          )
          return { entries: nextEntries }
        }),
    }),
    {
      name: 'openwaggle:diff-viewed:v1',
      version: 1,
      storage: createJSONStorage(mainWindowStorage),
      partialize: (state) => ({ entries: state.entries }),
    },
  ),
)
