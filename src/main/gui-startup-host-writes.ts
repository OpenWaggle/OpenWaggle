import { GuiSessionHostRetiredForUpgradeError } from './application/gui-session-command-router'
import { createLogger } from './logger'
import { onGuiMachineReconnected } from './session-host/gui-machine-client'
import { LocalSessionClientProtocolError } from './session-host/local-session-client-protocol-error'
import { isLocalSessionHostUnavailable } from './session-host/local-session-host-launcher'

const logger = createLogger('gui-startup')

/** When a pending write tries again; then every minute until a Host takes it. */
const RETRY_DELAYS_MS = [1_000, 2_000, 5_000, 15_000, 30_000, 60_000]
const LAST_RETRY_DELAY_MS = 60_000

/** Each write still waiting for a Host, by name: how to stop waiting. */
const pending = new Map<string, () => void>()

function refusedAsStopping(error: unknown) {
  return error instanceof LocalSessionClientProtocolError && error.code === 'host_draining'
}

/** A failure a later attempt can get past: a stopping, absent or handing-over Host. */
function worthRetrying(error: unknown) {
  if (refusedAsStopping(error) || isLocalSessionHostUnavailable(error)) return true
  if (error instanceof GuiSessionHostRetiredForUpgradeError) return true
  return error instanceof LocalSessionClientProtocolError && error.retryable === true
}

function retryDelay(attempt: number) {
  return RETRY_DELAYS_MS[attempt] ?? LAST_RETRY_DELAY_MS
}

/**
 * Tries the write again after a short delay, and at once when the machine connection is back. The
 * delay matters: the first machine connection of the process is not a reconnect, so a window
 * whose stopping Host exits before that connection opens never hears of the new Host otherwise.
 */
function keepPending(name: string, write: () => Promise<void>, attempt: number) {
  let waiting = true
  const timer = setTimeout(tryAgain, retryDelay(attempt))
  timer.unref?.()
  const stopListening = onGuiMachineReconnected(tryAgain)
  const stop = () => {
    waiting = false
    clearTimeout(timer)
    stopListening()
    if (pending.get(name) === stop) pending.delete(name)
  }
  pending.set(name, stop)

  function tryAgain() {
    if (!waiting) return
    stop()
    // A start that failed meanwhile, or a newer start of the same write, takes it over.
    let cancelled = false
    pending.set(name, () => {
      cancelled = true
    })
    write().then(
      () => {
        if (!cancelled) pending.delete(name)
      },
      (error: unknown) => {
        if (cancelled) return
        pending.delete(name)
        if (worthRetrying(error)) {
          keepPending(name, write, attempt + 1)
          return
        }
        logger.warn('A startup write failed once the Session Host was back', {
          write: name,
          error: error instanceof Error ? error.message : String(error),
        })
      },
    )
  }
}

/**
 * Makes a write the window owes its Session Host as it starts, such as the installer's Update
 * channel. A Host that is stopping, after `openwaggle host stop` or for an update while it waits
 * for a Run, refuses it; the window starts anyway, so it serves that Run's desktop tools, and the
 * write stays pending until a Host takes it. Any other failure still fails the start.
 */
export async function makeStartupHostWrite(name: string, write: () => Promise<void>) {
  pending.get(name)?.()
  try {
    await write()
  } catch (error) {
    if (!refusedAsStopping(error)) throw error
    logger.info('The Session Host is stopping; this write waits for the next one', { write: name })
    keepPending(name, write, 0)
  }
}

/** A start that failed drops its pending writes; its Retry makes them again. */
export function dropPendingStartupHostWrites() {
  for (const stop of [...pending.values()]) stop()
  pending.clear()
}
