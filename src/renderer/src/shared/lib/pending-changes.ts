import { create } from 'zustand'
import { createRendererLogger } from '@/shared/lib/logger'

const logger = createRendererLogger('pending-changes')

/** One key's change the Host has not answered: the value last asked for, and how many run. */
interface PendingChange<Value> {
  readonly value: Value
  readonly running: number
  /** The click that asked for `value`; a later click on the same key replaces it. */
  readonly click: number
}

export type PendingChanges<Value> = ReadonlyMap<string, PendingChange<Value>>

export interface PendingChangeRequest {
  /** Sends the change to the Host; rejects when the Host refuses it or fails. */
  readonly send: () => Promise<unknown>
  /**
   * Reads again what the change touched, and rejects when it could not (`throwOnError`): a query
   * otherwise resolves with the data from before the change.
   */
  readonly reread: () => Promise<unknown>
  /** Explains a refused or failed change, with a toast and any inline error. */
  readonly onFailure: (error: unknown) => void
}

let clicks = 0

/** Query tells its observers on a later task than the one its read resolves in. */
function observersTold() {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0)
  })
}

/** The waits before each new try of a read that failed after the Host accepted a change. */
const REREAD_RETRY_MS = [1_000, 5_000]

/** Sends each key's changes one at a time, in click order. */
export function createSendOrder() {
  /** Each key's last change sent or waiting to be. */
  const lastSends = new Map<string, Promise<unknown>>()
  return async (key: string, send: () => Promise<unknown>) => {
    const earlier = lastSends.get(key)
    const sent = earlier ? earlier.then(send, send) : send()
    lastSends.set(key, sent)
    try {
      await sent
    } finally {
      if (lastSends.get(key) === sent) lastSends.delete(key)
    }
  }
}

/**
 * Reads again, once more after each wait in `retries` while it fails and `wanted` holds. After an
 * accepted change the data from before it is wrong, so the change is shown while this goes on; a
 * refused one is over whatever the read says.
 */
async function readAgain(
  reread: () => Promise<unknown>,
  retries: readonly number[],
  wanted: () => boolean,
) {
  const [wait, ...later] = retries
  try {
    await reread()
    await observersTold()
  } catch (cause) {
    logger.warn('Could not read again after a change', { cause: String(cause) })
    if (wait === undefined) return
    await new Promise<void>((resolve) => {
      setTimeout(resolve, wait)
    })
    if (wanted()) await readAgain(reread, later, wanted)
  }
}

/**
 * Values the person changed that the Host has not confirmed yet, such as a switch's position or a
 * deleted row, kept apart from the data the Host answered. A surface shows the pending value over
 * the Host's from the click on, so a read that began before the click cannot bring the old value
 * back. The value stays until every change of its key has settled and the data was read again
 * after the last one: repeated clicks and a refusal both end at what the Host has, and a refusal
 * puts back only its own key. One key's changes go to the Host one at a time, in click order, so
 * the Host ends at the last click. Two kinds of change to the same things, such as a pause and a
 * delete, share a `sendInOrder` for that.
 */
export function createPendingChanges<Value>(sendInOrder = createSendOrder()) {
  const usePendingStore = create<{ readonly changes: PendingChanges<Value> }>(() => ({
    changes: new Map(),
  }))

  function update(
    key: string,
    next: (current: PendingChange<Value> | undefined) => PendingChange<Value> | undefined,
  ) {
    usePendingStore.setState(({ changes }) => {
      const updated = new Map(changes)
      const value = next(updated.get(key))
      if (value) updated.set(key, value)
      else updated.delete(key)
      return { changes: updated }
    })
  }

  /** Shows `value` for `key` at once, then asks the Host. Resolves true when the Host accepted. */
  async function change(key: string, value: Value, request: PendingChangeRequest) {
    clicks += 1
    const click = clicks
    update(key, (current) => ({ value, running: (current?.running ?? 0) + 1, click }))
    let accepted = true
    try {
      await sendInOrder(key, request.send)
    } catch (error) {
      accepted = false
      try {
        request.onFailure(error)
      } catch (cause) {
        logger.error('Could not explain a refused change', { cause: String(cause) })
      }
    }
    update(key, (current) => current && { ...current, running: current.running - 1 })
    const settled = usePendingStore.getState().changes.get(key)
    // A later click on the same key is still on its way: the last one to settle reads again.
    if (!settled || settled.running > 0) return accepted
    const newest = () => usePendingStore.getState().changes.get(key)?.click === settled.click
    try {
      await readAgain(request.reread, accepted ? REREAD_RETRY_MS : [], newest)
    } finally {
      update(key, (current) =>
        current?.click === settled.click && current.running === 0 ? undefined : current,
      )
    }
    return accepted
  }

  return {
    change,
    /** Every pending change, for a list that shows them over the Host's rows. */
    usePendingChanges: () => usePendingStore((state) => state.changes),
    /** The value a change of `key` asks for, or undefined when none is pending. */
    usePendingValue: (key: string) => usePendingStore((state) => state.changes.get(key)?.value),
  }
}
