import type { Logger } from '@shared/types/logger'
import { awaitWithSignal } from './await-with-signal'
import type { LocalSessionHostPaths } from './local-session-paths'
import type { EndpointListenerProbe } from './session-host-gone'

/**
 * How often a recovery wait asks whether a Host listens again. A probe only connects and closes,
 * so it launches nothing and costs the Host nothing.
 */
export const REMOTE_RECOVERY_PROBE_INTERVAL_MS = 2_000

interface RecoveryWaitDependencies {
  readonly wait: (milliseconds: number, signal?: AbortSignal) => Promise<void>
  readonly logger: Pick<Logger, 'error'>
}

/** What a wait probes, and whether this recovery already found nothing listening. */
export interface RecoveryHostWatch {
  readonly paths: LocalSessionHostPaths
  readonly refreshPaths: (paths: LocalSessionHostPaths) => Promise<LocalSessionHostPaths>
  readonly hasNoListener: EndpointListenerProbe
  readonly armed: boolean
}

type EndpointAnswer = 'nothing-listens' | 'answers' | 'unknown'

/** Codes a connect fails with when nothing listens at the endpoint: no socket file, or no pipe. */
const NOTHING_LISTENS_CODES: ReadonlySet<unknown> = new Set(['ECONNREFUSED', 'ENOENT'])

/** Whether a failed subscription found no Host: its connect was refused or found no socket. */
export function connectFoundNothingListening(error: unknown) {
  if (typeof error !== 'object' || error === null) return false
  if (!('syscall' in error) || error.syscall !== 'connect') return false
  return 'code' in error && NOTHING_LISTENS_CODES.has(error.code)
}

/** Whether anything listens at the Host's endpoint now, read again in case it was rotated. */
export async function probeRecoveryEndpoint(
  watch: Omit<RecoveryHostWatch, 'armed'>,
  signal: AbortSignal,
) {
  let answer: EndpointAnswer = 'unknown'
  try {
    const paths = await watch.refreshPaths(watch.paths)
    answer = (await watch.hasNoListener(paths.endpoint, signal)) ? 'nothing-listens' : 'answers'
  } catch {
    // An endpoint that cannot be read or probed says nothing either way.
  }
  return answer
}

/**
 * Probes the endpoint every couple of seconds until `stop` aborts. True once something answers
 * where, earlier in this recovery, nothing listened: a Host started meanwhile, by this window or
 * by another client such as the CLI. A Host that answered all along (frozen, or throttling
 * authentication) never ends the wait, so its backoff stands.
 */
async function hostStartedListening(
  dependencies: RecoveryWaitDependencies,
  watch: RecoveryHostWatch,
  stop: AbortSignal,
) {
  let armed = watch.armed
  while (!stop.aborted) {
    try {
      await awaitWithSignal(dependencies.wait(REMOTE_RECOVERY_PROBE_INTERVAL_MS, stop), stop)
    } catch {
      return false
    }
    if (stop.aborted) return false
    const answer = await probeRecoveryEndpoint(watch, stop)
    if (answer === 'nothing-listens') armed = true
    if (answer === 'answers' && armed) return true
  }
  return false
}

function waitWithTimer(milliseconds: number, signal: AbortSignal) {
  signal.throwIfAborted()
  return new Promise<void>((resolve, reject) => {
    let settled = false
    const finish = (settle: () => void) => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', abort)
      settle()
    }
    const timer = setTimeout(() => finish(resolve), milliseconds)
    const abort = () => {
      clearTimeout(timer)
      finish(() => reject(signal.reason))
    }
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
  })
}

/** Waits `delayMs`, or less once `interrupt` aborts; false only when the pump stopped. */
async function waitOut(
  input: {
    readonly dependencies: RecoveryWaitDependencies
    readonly delayMs: number
    readonly signal: AbortSignal
    readonly failureMessage: string
  },
  interrupt: AbortSignal | undefined,
) {
  const signal = interrupt ? AbortSignal.any([input.signal, interrupt]) : input.signal
  try {
    await awaitWithSignal(input.dependencies.wait(input.delayMs, signal), signal)
    return true
  } catch (error) {
    if (input.signal.aborted) return false
    if (interrupt?.aborted) return true
    input.dependencies.logger.error(input.failureMessage, {
      error: error instanceof Error ? error.message : String(error),
    })
    try {
      await waitWithTimer(input.delayMs, signal)
      return true
    } catch {
      return !input.signal.aborted
    }
  }
}

/**
 * Waits before the next reconnect. With `hostWatch`, the wait ends early once a Host listens
 * again where none did, so a window waiting out a long backoff reconnects as soon as one is back.
 */
export async function waitForReconnect(input: {
  readonly dependencies: RecoveryWaitDependencies
  readonly delayMs: number
  readonly signal: AbortSignal
  readonly failureMessage: string
  readonly hostWatch?: RecoveryHostWatch
}) {
  const { hostWatch } = input
  if (!hostWatch) return waitOut(input, undefined)
  const waited = new AbortController()
  const hostListens = new AbortController()
  const watching = hostStartedListening(
    input.dependencies,
    hostWatch,
    AbortSignal.any([input.signal, waited.signal]),
  ).then((started) => {
    if (started) hostListens.abort()
  })
  try {
    return await waitOut(input, hostListens.signal)
  } finally {
    waited.abort()
    await watching
  }
}
