import { TIME_UNIT } from '@shared/constants/time'

/** A wait shorter than this is waited without telling the person. */
export const PROVIDER_BACKOFF_SHOWN_FROM_MS = TIME_UNIT.MILLISECONDS_PER_SECOND

interface ProviderBackoff {
  /** When the provider accepts requests again, in epoch milliseconds. */
  readonly until: number
  /** The provider's display name, for the status row. */
  readonly providerName: string
}

export interface ProviderBackoffWait {
  readonly remainingMs: number
  readonly providerName: string
}

/** The provider connection a request goes to: Runs that share it share its rate limit. */
export function providerConnectionKey(model: {
  readonly provider: string
  readonly baseUrl: string
}) {
  return `${model.provider}\n${model.baseUrl}`
}

function sleep(milliseconds: number, signal: AbortSignal | undefined) {
  return new Promise<void>((resolve) => {
    if (signal?.aborted) {
      resolve()
      return
    }
    const done = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, milliseconds)
    signal?.addEventListener('abort', done, { once: true })
  })
}

/** A timer stands still while the computer sleeps, so a hold reads the clock this often. */
const WALL_CLOCK_CHECK_MS = 15_000

export interface ProviderBackoffWaitOptions {
  readonly signal: AbortSignal | undefined
  /** Called before each wait the person should see, and again when another Run extends it. */
  readonly onWait: (wait: ProviderBackoffWait) => void
}

/**
 * The rate-limit waits of the Session Host's provider connections (ADR 0030, amended for #511).
 * A Run whose provider answered 429 with a wait records it here, and every Run about to send a
 * request on that connection, the Queen's or a Worker's, waits until then instead of being
 * refused too. A wait only ever names a time, never another Run, so no Run waits on one that
 * waits on it, and the Run that recorded it waits for nothing more than its own retry delay.
 */
export function createProviderBackoffs(now: () => number = Date.now) {
  const backoffs = new Map<string, ProviderBackoff>()

  function remaining(key: string) {
    const backoff = backoffs.get(key)
    if (!backoff) return undefined
    const remainingMs = backoff.until - now()
    if (remainingMs > 0) return { remainingMs, providerName: backoff.providerName }
    backoffs.delete(key)
    return undefined
  }

  return {
    /** Records that the connection refuses requests for `waitMs`; a later end wins. */
    note(key: string, waitMs: number, providerName: string) {
      const until = now() + waitMs
      const current = backoffs.get(key)
      if (waitMs <= 0 || (current && current.until >= until)) return
      backoffs.set(key, { until, providerName })
    },
    remaining,
    /**
     * Waits until the connection's recorded wait is over, or `signal` aborts. Returns whether it
     * waited long enough to tell the person.
     */
    async wait(key: string, options: ProviderBackoffWaitOptions) {
      let shown = false
      let current = remaining(key)
      while (current && !options.signal?.aborted) {
        if (current.remainingMs >= PROVIDER_BACKOFF_SHOWN_FROM_MS) {
          options.onWait(current)
          shown = true
        }
        const until = now() + current.remainingMs
        for (let left = current.remainingMs; left > 0 && !options.signal?.aborted;) {
          await sleep(Math.min(left, WALL_CLOCK_CHECK_MS), options.signal)
          left = until - now()
        }
        current = remaining(key)
      }
      return shown
    },
  }
}

export type ProviderBackoffs = ReturnType<typeof createProviderBackoffs>

/** The Session Host's one record: every Run in this process shares it. */
export const providerBackoffs = createProviderBackoffs()
