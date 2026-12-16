import { scriptEnv } from './support/env'

const MS_PER_MINUTE = 60_000
/** A launcher nobody is watching (an agent's shell, `nohup`) stops itself after this long. */
const UNATTENDED_LIFETIME_MINUTES = 30
const WATCH_INTERVAL_MS = 1_000

/**
 * How long the launcher may run, in minutes, or null for no limit. `OPENWAGGLE_QA_MAX_MINUTES`
 * sets it (`0` for no limit). Without it, a launcher started from a terminal has no limit, because
 * closing the terminal stops it, and any other launcher gets the unattended default: an agent that
 * forgot its app, or whose Run was interrupted, would otherwise leave it running for good.
 */
export function qaLifetimeMinutes(environment: NodeJS.ProcessEnv, attended: boolean) {
  const configured = scriptEnv(environment).OPENWAGGLE_QA_MAX_MINUTES
  if (configured === undefined || configured === '') {
    return attended ? null : UNATTENDED_LIFETIME_MINUTES
  }
  const minutes = Number(configured)
  if (!Number.isFinite(minutes) || minutes < 0) {
    throw new Error(
      `OPENWAGGLE_QA_MAX_MINUTES must be a number of minutes, or 0 for no limit; got "${configured}".`,
    )
  }
  return minutes === 0 ? null : minutes
}

export type QaSelfStopReason =
  | { readonly kind: 'lifetime'; readonly minutes: number }
  | { readonly kind: 'orphaned'; readonly parentPid: number }

export function describeQaSelfStop(reason: QaSelfStopReason) {
  return reason.kind === 'lifetime'
    ? `reached its ${reason.minutes} minute limit (OPENWAGGLE_QA_MAX_MINUTES)`
    : `the process that started it (PID ${reason.parentPid}) is gone`
}

interface QaSelfStopClock {
  readonly now: () => number
  readonly every: (milliseconds: number, check: () => void) => () => void
}

const systemClock: QaSelfStopClock = {
  now: () => Date.now(),
  every: (milliseconds, check) => {
    const timer = setInterval(check, milliseconds)
    // The watch must never be what keeps the launcher alive.
    timer.unref()
    return () => clearInterval(timer)
  },
}

/**
 * Whether the process that started the launcher is gone. On POSIX an orphan's parent PID changes;
 * on Windows it does not, so the starter's own liveness is checked too. `starterPid` must be read
 * when the launcher starts: read after its starter died, the parent PID is already the new one.
 */
export function isQaLauncherOrphaned(input: {
  readonly starterPid: number
  readonly currentParentPid: number
  readonly isProcessAlive: (pid: number) => boolean
}) {
  return input.currentParentPid !== input.starterPid || !input.isProcessAlive(input.starterPid)
}

/**
 * Calls `onStop` once when the launcher should stop on its own: the process that started it is
 * gone, or its lifetime is over. Signals cover a terminal that closes; this covers a starter that
 * was killed, which sends the launcher nothing. `parentPid` is the starter's PID as read when the
 * launcher started. Returns a function that ends the watch.
 */
export function watchQaLauncher(input: {
  readonly lifetimeMinutes: number | null
  readonly parentPid: number
  readonly currentParentPid: () => number
  readonly isProcessAlive: (pid: number) => boolean
  readonly onStop: (reason: QaSelfStopReason) => void
  readonly clock?: QaSelfStopClock
}) {
  const clock = input.clock ?? systemClock
  const { lifetimeMinutes, parentPid } = input
  const startedAt = clock.now()
  const reasonToStop = () => {
    const orphaned = isQaLauncherOrphaned({
      starterPid: parentPid,
      currentParentPid: input.currentParentPid(),
      isProcessAlive: input.isProcessAlive,
    })
    if (orphaned) {
      return { kind: 'orphaned', parentPid } satisfies QaSelfStopReason
    }
    if (lifetimeMinutes !== null && clock.now() - startedAt >= lifetimeMinutes * MS_PER_MINUTE) {
      return { kind: 'lifetime', minutes: lifetimeMinutes } satisfies QaSelfStopReason
    }
    return null
  }
  const stopWatching = clock.every(WATCH_INTERVAL_MS, () => {
    const reason = reasonToStop()
    if (reason === null) return
    stopWatching()
    input.onStop(reason)
  })
  return stopWatching
}
