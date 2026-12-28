import { useSyncExternalStore } from 'react'
import { formatSessionDuration } from '../lib/session-duration'

const TICK_INTERVAL_MS = 1000

/**
 * Shared 1-second visibility-aware clock. Only active while at least one live sidebar timer is
 * mounted and the document is visible, so idle sidebars schedule zero timers and ticking timers
 * re-render only their own leaf span, never the parent card or list.
 */
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | null = null
let currentNow = Date.now()

function emitTick() {
  currentNow = Date.now()
  for (const listener of listeners) listener()
}

function syncTimer() {
  const hidden = globalThis.document?.visibilityState === 'hidden'
  if (listeners.size === 0 || hidden) {
    if (timer !== null) {
      clearInterval(timer)
      timer = null
    }
    return
  }
  if (timer === null) {
    emitTick()
    timer = setInterval(emitTick, TICK_INTERVAL_MS)
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', syncTimer)
}

function subscribeSecondTick(listener: () => void) {
  listeners.add(listener)
  syncTimer()
  return () => {
    listeners.delete(listener)
    syncTimer()
  }
}

function getNowSnapshot() {
  return currentNow
}

function TickingSessionDuration({
  startedAt,
  prefix,
}: {
  readonly startedAt: number
  readonly prefix: string
}) {
  const now = useSyncExternalStore(subscribeSecondTick, getNowSnapshot, getNowSnapshot)
  const label = formatSessionDuration(now - startedAt)
  if (label === '') return null
  return (
    <span data-qa="sidebar-row-duration" className="tabular-nums">
      {`${prefix}${label}`}
    </span>
  )
}

/** Leaf span that ticks elapsed time for an active Run without re-rendering its parent card. */
export function SessionLiveDuration({
  startedAt,
  prefix = ' · ',
}: {
  readonly startedAt: number | undefined
  readonly prefix?: string
}) {
  if (startedAt === undefined) return null
  return <TickingSessionDuration startedAt={startedAt} prefix={prefix} />
}
