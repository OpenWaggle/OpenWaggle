import * as FileSystem from 'effect/FileSystem'
import { createLogger } from './logger'
import { runPlatformEffect } from './platform/platform-services'
import { describeError } from './utils/describe-error'

const logger = createLogger('session-host-cli')

export const UNADOPTABLE_HOST_SWEEP_INTERVAL_MS = 60_000

/**
 * Stops the Host from a timer or an event, where nothing awaits the stop: a stage that fails is
 * logged instead of becoming an unhandled rejection.
 */
export function stopUnawaited(stop: () => Promise<void> | void) {
  void Promise.resolve()
    .then(stop)
    .catch((error: unknown) => {
      logger.error('Session Host stop failed', { error: describeError(error) })
    })
}

const endpointExists = (endpoint: string) =>
  runPlatformEffect(FileSystem.FileSystem.use((fs) => fs.exists(endpoint)))
const noop = () => undefined

/**
 * QA leases and temporary userData roots delete the endpoint socket while the detached
 * Host outlives them. Such a Host can never be adopted again, so stop it instead of
 * leaking until reboot. Unix sockets only: Windows named pipes have no filesystem path.
 */
export function watchUnadoptableSessionHostEndpoint(input: {
  readonly endpoint: string
  readonly endpointDirectory: string | null
  readonly stop: () => Promise<void> | void
  readonly intervalMs?: number
}) {
  if (!input.endpoint || !input.endpointDirectory) return () => undefined
  const timer = setInterval(() => {
    // A failed check (not a missing endpoint) waits for the next sweep, as `existsSync` did.
    void endpointExists(input.endpoint).then((exists) => {
      if (!exists) stopUnawaited(input.stop)
    }, noop)
  }, input.intervalMs ?? UNADOPTABLE_HOST_SWEEP_INTERVAL_MS)
  timer.unref()
  return () => clearInterval(timer)
}
