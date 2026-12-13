import { LocalSessionClientProtocolError } from './local-session-client-protocol-error'
import { REMOTE_RECONNECT_DELAY_MS } from './session-host-renderer-recovery'

type Wait = (milliseconds: number, signal: AbortSignal) => Promise<void>

/**
 * Whether the attempt failed on the Host's authentication. Each attempt with a rejected
 * credential counts toward the Host-wide authentication throttle, which also locks the CLI out.
 */
function isAuthenticationRefusal(error: unknown) {
  return (
    error instanceof LocalSessionClientProtocolError &&
    (error.code === 'authentication_failed' || error.code === 'authentication_throttled')
  )
}

/**
 * The machine connection's sleep between failed attempts. A request waiting for the connection
 * shortens it to the base delay from when it began, never less, so callers in a hurry cannot make
 * attempts closer together than that. An authentication refusal is never shortened.
 */
export class GuiMachineRetrySleep {
  private shorten: (() => void) | null = null

  private readonly wait: Wait
  private readonly now: () => number

  constructor(wait: Wait, now: () => number) {
    this.wait = wait
    this.now = now
  }

  /** A request waits for the connection. */
  hurry() {
    this.shorten?.()
  }

  async sleep(
    milliseconds: number,
    input: {
      readonly lastError: unknown
      /** Requests already wait, so the sleep starts short. */
      readonly hurried: boolean
      readonly stopped: AbortSignal
    },
  ) {
    const startedAt = this.now()
    const shortenable = !isAuthenticationRefusal(input.lastError)
    const shortest = startedAt + Math.min(milliseconds, REMOTE_RECONNECT_DELAY_MS)
    let endsAt = shortenable && input.hurried ? shortest : startedAt + milliseconds
    let interrupt = new AbortController()
    this.shorten = shortenable
      ? () => {
          if (shortest >= endsAt) return
          endsAt = shortest
          interrupt.abort()
        }
      : null
    try {
      while (!input.stopped.aborted) {
        const remaining = endsAt - this.now()
        if (remaining <= 0) return
        interrupt = new AbortController()
        await this.wait(remaining, AbortSignal.any([input.stopped, interrupt.signal]))
        if (!interrupt.signal.aborted) return
      }
    } finally {
      this.shorten = null
    }
  }
}
