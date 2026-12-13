import type { StateStorage } from 'zustand/middleware'
import { isPopOutWindow } from './window-role'

function memoryStorage(read: (key: string) => string | null) {
  const changed = new Map<string, string | null>()
  const storage: StateStorage = {
    getItem: (key) => (changed.has(key) ? (changed.get(key) ?? null) : read(key)),
    setItem: (key, value) => {
      changed.set(key, value)
    },
    removeItem: (key) => {
      changed.set(key, null)
    },
  }
  return storage
}

/**
 * Where a persisted UI store keeps its state: `localStorage` in the main window. A Session pop-out
 * starts from what the main window saved and keeps its own changes in memory: a store persists its
 * whole value, so a write from the pop-out's copy would undo the main window's changes made since.
 * Outside a DOM (tests) it is memory only.
 */
export function mainWindowStorage() {
  if (typeof window === 'undefined') return memoryStorage(() => null)
  const local = window.localStorage
  if (isPopOutWindow()) return memoryStorage((key) => local.getItem(key))
  const storage: StateStorage = local
  return storage
}
