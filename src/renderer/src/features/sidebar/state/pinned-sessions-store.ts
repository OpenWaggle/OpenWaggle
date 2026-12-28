import { matchBy } from '@openwaggle/ts-match'
import type { SessionId } from '@shared/types/brand'
import type { PinnedSession } from '@shared/types/session'
import { keyBetween } from '@shared/utils/pinned-sessions-sort-key'
import { create } from 'zustand'
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware'
import {
  DEFAULT_PINNED_SORT_MODE,
  type PinnedSortMode,
} from '@/features/sidebar/lib/pinned-sessions'
import { api } from '@/shared/lib/ipc'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
import { createRendererLogger } from '@/shared/lib/logger'
import { readPinnedSessions } from '@/shared/lib/pinned-sessions-read'
import { useUIStore } from '@/shell/ui-store'

const logger = createRendererLogger('pinned-sessions')

interface PinNeighbours {
  readonly afterSessionId: SessionId | null
  readonly beforeSessionId: SessionId | null
}

/** A pin, unpin or move the person made, shown before the Host answers it. */
type PinChange =
  | { readonly kind: 'pin'; readonly pinnedAt: number }
  | { readonly kind: 'unpin' }
  | ({ readonly kind: 'move' } & PinNeighbours)

interface PendingPinChange {
  readonly id: number
  readonly sessionId: SessionId
  readonly change: PinChange
  /** When the Host answered it, on the store's clock; null while it is out. */
  readonly answeredAt: number | null
}

/**
 * Pinned sessions (issue #97).
 *
 * Two kinds of state with deliberately different homes (ADR 0019):
 *
 * - `pins` — the Pinned sessions and their Manual order. Owned by the main process and
 *   only mirrored here, so it is never persisted by this store.
 * - `sortMode` — the Pinned sort, a local view preference, persisted to localStorage.
 *   `partialize` keeps `pins` out of storage so a stale mirror can never be restored.
 *
 * `pins` shows a pin, unpin or move at the click: it is the last pins read from the Host with
 * the changes still out applied on top, in the order they were made. A change stops being applied
 * once a read that started after the Host answered it has landed, so a read already in flight at
 * the click cannot show the old pins again. A refused change stops at once, and a toast says why.
 */
interface PinnedSessionsState {
  readonly pins: readonly PinnedSession[]
  readonly pinsLoaded: boolean
  /** The pins as the Host last answered them. */
  readonly hostPins: readonly PinnedSession[]
  readonly pending: readonly PendingPinChange[]
  readonly sortMode: PinnedSortMode
  readonly loadPins: () => Promise<void>
  readonly setSortMode: (sortMode: PinnedSortMode) => void
  readonly pinSession: (sessionId: SessionId) => Promise<void>
  readonly unpinSession: (sessionId: SessionId) => Promise<void>
  readonly movePin: (sessionId: SessionId, neighbours: PinNeighbours) => Promise<void>
}

/** Memory-backed storage so the store is safe to construct without a DOM (tests). */
function resolveStorage() {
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

function inManualOrder(pins: readonly PinnedSession[]) {
  return [...pins].sort((left, right) =>
    left.sortKey < right.sortKey ? -1 : left.sortKey > right.sortKey ? 1 : 0,
  )
}

/**
 * A move as the Host makes it (`movePinnedSession`): neighbours no longer pinned are open bounds,
 * and a move that would not change the order changes nothing.
 */
function movedPins(pins: readonly PinnedSession[], sessionId: SessionId, move: PinNeighbours) {
  const moving = pins.find((pin) => pin.sessionId === sessionId)
  if (!moving) return pins
  const keyOf = (id: SessionId | null) =>
    id === null ? null : (pins.find((pin) => pin.sessionId === id)?.sortKey ?? null)
  const after = keyOf(move.afterSessionId)
  const before = keyOf(move.beforeSessionId)
  if (after !== null && before !== null && after >= before) return pins
  if (after === moving.sortKey || before === moving.sortKey) return pins
  const sortKey = keyBetween(after, before)
  return pins.map((pin) => (pin === moving ? { ...pin, sortKey } : pin))
}

/** The pins with one change applied, the way the Host applies it. */
function withPinChange(pins: readonly PinnedSession[], pending: PendingPinChange) {
  const { sessionId } = pending
  const pinned = pins.some((pin) => pin.sessionId === sessionId)
  return matchBy(pending.change, 'kind')
    .with('pin', ({ pinnedAt }) =>
      pinned
        ? pins
        : [
            ...pins,
            { sessionId, pinnedAt, sortKey: keyBetween(pins.at(-1)?.sortKey ?? null, null) },
          ],
    )
    .with('unpin', () => pins.filter((pin) => pin.sessionId !== sessionId))
    .with('move', (move) => movedPins(pins, sessionId, move))
    .exhaustive()
}

function shownPins(hostPins: readonly PinnedSession[], pending: readonly PendingPinChange[]) {
  let pins = inManualOrder(hostPins)
  for (const change of pending) {
    try {
      pins = inManualOrder(withPinChange(pins, change))
    } catch (error) {
      // A key the Host never writes; show its pins and leave the order to its answer.
      logger.warn('Could not show a pin change before the Host answered', { error: String(error) })
    }
  }
  return pins
}

export const usePinnedSessionsStore = create<PinnedSessionsState>()(
  persist(
    (set, get) => {
      /** Orders the reads and the answers: a change answered before a read started is in it. */
      let clock = 0
      let lastReadApplied = 0
      let nextChangeId = 0
      /** The Host gets the changes one at a time, in the order they were made. */
      let sending: Promise<unknown> = Promise.resolve()

      function setPending(change: (pending: readonly PendingPinChange[]) => PendingPinChange[]) {
        set((state) => {
          const pending = change(state.pending)
          return { pending, pins: shownPins(state.hostPins, pending) }
        })
      }

      async function mutate(
        operation: string,
        sessionId: SessionId,
        change: PinChange,
        send: () => Promise<void>,
      ) {
        nextChangeId += 1
        const id = nextChangeId
        setPending((pending) => [...pending, { id, sessionId, change, answeredAt: null }])
        const sent = sending.then(send)
        sending = sent.catch(() => undefined)
        try {
          await sent
          clock += 1
          const answeredAt = clock
          setPending((pending) =>
            pending.map((entry) => (entry.id === id ? { ...entry, answeredAt } : entry)),
          )
        } catch (error) {
          logger.warn(`Failed to ${operation}`, { error: String(error) })
          setPending((pending) => pending.filter((entry) => entry.id !== id))
          useUIStore
            .getState()
            .showToast(`Failed to ${operation}: ${ipcErrorMessage(error)}`, 'error')
        }
        await get().loadPins()
      }

      return {
        pins: [],
        pinsLoaded: false,
        hostPins: [],
        pending: [],
        sortMode: DEFAULT_PINNED_SORT_MODE,

        loadPins: async () => {
          clock += 1
          const startedAt = clock
          try {
            const hostPins = await readPinnedSessions()
            // A read that started before another one already shown is older than it.
            if (startedAt < lastReadApplied) return
            lastReadApplied = startedAt
            set((state) => {
              const pending = state.pending.filter(
                (entry) => entry.answeredAt === null || entry.answeredAt > startedAt,
              )
              return { hostPins, pending, pins: shownPins(hostPins, pending), pinsLoaded: true }
            })
          } catch (error) {
            logger.warn('Failed to load pinned sessions', { error: String(error) })
          }
        },

        setSortMode: (sortMode) => set({ sortMode }),

        pinSession: (sessionId) =>
          mutate('pin session', sessionId, { kind: 'pin', pinnedAt: Date.now() }, () =>
            api.pinSession(sessionId),
          ),

        unpinSession: (sessionId) =>
          mutate('unpin session', sessionId, { kind: 'unpin' }, () => api.unpinSession(sessionId)),

        movePin: (sessionId, neighbours) =>
          mutate('move pinned session', sessionId, { kind: 'move', ...neighbours }, () =>
            api.movePinnedSession({
              sessionId,
              afterSessionId: neighbours.afterSessionId,
              beforeSessionId: neighbours.beforeSessionId,
            }),
          ),
      }
    },
    {
      name: 'openwaggle:pinned-sessions:v1',
      version: 1,
      storage: createJSONStorage(resolveStorage),
      // Manual order lives in the database, never in localStorage.
      partialize: (state) => ({ sortMode: state.sortMode }),
    },
  ),
)
