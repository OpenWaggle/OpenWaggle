/**
 * When the user last dismissed a failed turn's error card, per Session. The card is rebuilt from
 * the transcript each time the Session is shown, in the main window, after a reload or in a Session
 * pop-out, so a dismissal has to outlive the window that made it. A failure on a message created
 * after that time is a new one and shows its card.
 *
 * Both windows write this key, so a write merges into what storage holds now instead of putting
 * back this window's older copy, as the reading positions and the prompt history do.
 *
 * Plain module state, not a zustand store: it loads on demand with the restored card
 * (`durable-turn-failure.ts`), and a chunk loaded on demand that imports a module the initial
 * bundle shares splits that module into a chunk of its own, one more request at every start.
 */

const STORAGE_KEY = 'openwaggle:dismissed-turn-failures:v1'
/** Enough for every Session a person comes back to; the oldest dismissal goes first. */
const MAX_SESSIONS = 100

function isEntry(entry: unknown): entry is readonly [string, number] {
  return Array.isArray(entry) && typeof entry[0] === 'string' && Number.isFinite(entry[1])
}

function storage() {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function readDismissals() {
  const dismissals = new Map<string, number>()
  try {
    const raw = storage()?.getItem(STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    if (!Array.isArray(parsed)) return dismissals
    for (const entry of parsed) {
      if (isEntry(entry)) dismissals.set(entry[0], entry[1])
    }
  } catch {
    // Unreadable storage holds no dismissals: the cards show again, nothing else breaks.
  }
  return dismissals
}

function writeDismissals(dismissals: ReadonlyMap<string, number>) {
  try {
    storage()?.setItem(STORAGE_KEY, JSON.stringify([...dismissals]))
  } catch {
    // Storage is best effort: without it a dismissal lasts until this window shows another Session.
  }
}

let dismissals: ReadonlyMap<string, number> = readDismissals()
const listeners = new Set<() => void>()

function replaceDismissals(next: ReadonlyMap<string, number>) {
  dismissals = next
  for (const listener of listeners) listener()
}

/** The dismissal times by Session; a new map after every change. */
export function turnFailureDismissals() {
  return dismissals
}

export function dismissTurnFailures(sessionId: string, at: number) {
  const next = readDismissals()
  next.delete(sessionId)
  next.set(sessionId, at)
  for (const oldest of next.keys()) {
    if (next.size <= MAX_SESSIONS) break
    next.delete(oldest)
  }
  writeDismissals(next)
  replaceDismissals(next)
}

export function subscribeToTurnFailureDismissals(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

// The other window dismissed a card: take its write, so a Session it returns shows no card.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== null && event.key !== STORAGE_KEY) return
    replaceDismissals(readDismissals())
  })
}
