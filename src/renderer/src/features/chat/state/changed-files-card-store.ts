import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { mainWindowStorage } from '@/shared/lib/main-window-storage'

interface ChangedFilesCardState {
  /** Persisted per session+turn (ADR 0034); absent = apply the auto-expand rule. */
  readonly expandedByCardKey: Record<string, boolean>
  readonly setExpanded: (cardKey: string, expanded: boolean) => void
}

export function changedFilesCardKey(sessionId: string | null, turnId: string) {
  return `${sessionId ?? 'sessionless'}:${turnId}`
}

export const useChangedFilesCardStore = create<ChangedFilesCardState>()(
  persist(
    (set) => ({
      expandedByCardKey: {},
      setExpanded: (cardKey, expanded) =>
        set((state) => ({
          expandedByCardKey: { ...state.expandedByCardKey, [cardKey]: expanded },
        })),
    }),
    { name: 'openwaggle:changed-files-card:v1', storage: createJSONStorage(mainWindowStorage) },
  ),
)
