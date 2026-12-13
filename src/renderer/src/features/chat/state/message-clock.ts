import { TIME_UNIT } from '@shared/constants/time'
import { useSyncExternalStore } from 'react'

/**
 * One clock every message time in the transcript reads, so their ages move on together: a single
 * interval while any time is mounted, not one per message. Only the chat surface imports it; the
 * shared `useNow` is also imported by lazy Settings chunks, which made it a chunk of its own on the
 * chat-ready path (`.agents/memory/performance.md`, "Why a renderer change adds an initial chunk").
 */
const TICK_MS = TIME_UNIT.THIRTY_SECONDS_MS
const listeners = new Set<() => void>()
let now = Date.now()
let timer: ReturnType<typeof setInterval> | null = null

function tick() {
  now = Date.now()
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  if (timer === null) {
    // The clock stopped while no time was mounted: catch up before the first tick.
    now = Date.now()
    timer = setInterval(tick, TICK_MS)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size > 0 || timer === null) return
    clearInterval(timer)
    timer = null
  }
}

function currentTime() {
  // Stopped since the last tick: the first render after it reads the time now, not a stale one.
  // Re-reading only once a tick old keeps repeated reads in one render equal.
  if (timer === null && Math.abs(Date.now() - now) >= TICK_MS) now = Date.now()
  return now
}

/** The current time, re-read every 30 seconds while any message time is mounted. */
export function useMessageClock() {
  return useSyncExternalStore(subscribe, currentTime)
}
