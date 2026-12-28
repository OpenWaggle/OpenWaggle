import type { StateStorage } from 'zustand/middleware'

const WRITE_DELAY_MS = 500

/** Memory-backed storage so the store is safe to construct without a DOM (tests). */
export function resolveSidebarViewStorage() {
  if (typeof window !== 'undefined') return window.localStorage
  const memory = new Map<string, string>()
  return {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => {
      memory.set(key, value)
    },
    removeItem: (key) => {
      memory.delete(key)
    },
  } satisfies StateStorage
}

/**
 * Defer writes, coalesce them, and skip writes that would not change anything.
 * Pending writes flush on `pagehide` so quitting the app does not discard the last change.
 */
export function debouncedSidebarViewStorage(inner: StateStorage, delayMs = WRITE_DELAY_MS) {
  const pending = new Map<string, string>()
  const lastWritten = new Map<string, string>()
  let timer: ReturnType<typeof setTimeout> | null = null

  function flush() {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    for (const [key, value] of pending) {
      if (lastWritten.get(key) === value) continue
      inner.setItem(key, value)
      lastWritten.set(key, value)
    }
    pending.clear()
  }

  if (typeof window !== 'undefined') window.addEventListener('pagehide', flush)

  return {
    getItem: (key) => {
      const queued = pending.get(key)
      if (queued !== undefined) return queued
      const stored = inner.getItem(key)
      if (typeof stored === 'string') lastWritten.set(key, stored)
      return stored
    },
    setItem: (key, value) => {
      if (lastWritten.get(key) === value && !pending.has(key)) return
      pending.set(key, value)
      if (timer === null) timer = setTimeout(flush, delayMs)
    },
    removeItem: (key) => {
      pending.delete(key)
      lastWritten.delete(key)
      inner.removeItem(key)
    },
  } satisfies StateStorage
}
