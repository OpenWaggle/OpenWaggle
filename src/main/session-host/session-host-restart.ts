/**
 * Session Host restart (ADR 0109): end the running Host on the person's request and leave a fresh
 * one from the client's own login. `openwaggle host restart`, `host start` for a stale Host, and
 * the desktop app share this one module; each brings its own way to ask about active Runs.
 *
 * 1. The client checks its own user lookup: a shell of an ended login would start a stale Host.
 * 2. With active Runs, or Runs it cannot count, the caller confirms first.
 * 3. It sends `local-host-v1` stop with `purpose: 'restart'`; the Host interrupts its Runs.
 * 4. It waits up to 20 seconds for the process to exit, then kills it, only with proof
 *    (`session-host-kill.ts`). A Host a systemd user service runs is restarted by systemd instead.
 * 5. It starts a Host, or attaches to the one another client started first, and checks that it is
 *    a new instance.
 */
import type { UserLookupResult } from '@shared/domain/stale-session-host'
import {
  killRecordedSessionHost,
  type KnownHost,
  type SessionHostKillDependencies,
} from './session-host-kill'
import type { InspectedSessionHost, SessionHostRestartOutcome } from './session-host-restart-types'
import {
  type SessionHostReleaseDependencies,
  type StoppingHost,
  waitForStoppedHost,
} from './session-host-update-release'

/** How long a Host gets to exit after a restart asked it to stop, before it is killed. */
export const SESSION_HOST_RESTART_EXIT_WAIT_MS = 20_000
/** How long a service Host gets to answer after systemd restarted it; a first start may migrate. */
export const SERVICE_HOST_ANSWER_WAIT_MS = 60_000
const SERVICE_HOST_POLL_INTERVAL_MS = 500

export interface SessionHostRestartDependencies {
  readonly lookUpOwnUser: () => Promise<UserLookupResult>
  /** Never starts a Host. */
  readonly inspect: () => Promise<InspectedSessionHost>
  /** Asks about the Runs a restart stops: a count, or `null` when unknown. True goes on. */
  readonly confirmRuns: (activeRuns: number | null) => Promise<boolean>
  /** Sends the restart stop; throws when the Host is gone or does not answer. */
  readonly requestStop: () => Promise<StoppingHost>
  /** Whether a failed stop request means no Host is listening any more. */
  readonly isHostGone: (error: unknown) => boolean
  /** Whether it means the Host did not answer, rather than that it refused. */
  readonly isUnanswered: (error: unknown) => boolean
  readonly release: Pick<SessionHostReleaseDependencies, 'probe' | 'processExists'>
  readonly kill: Omit<SessionHostKillDependencies, 'now' | 'wait' | 'processExists'>
  /** Starts a Host, or attaches to one another client started; returns its instance id. */
  readonly start: () => Promise<string>
  /** Restarts the systemd user service that runs the Host; present only when one does. */
  readonly restartService?: () => Promise<string | undefined>
  readonly now: () => number
  readonly wait: (milliseconds: number) => Promise<void>
}

/**
 * Who the Host is: from its status, or from its handover answer. A Host that does not answer is
 * known by its process record, if it has one.
 */
async function knownHostOf(
  host: Exclude<InspectedSessionHost, { state: 'not-running' }>,
  dependencies: SessionHostRestartDependencies,
) {
  if (host.state === 'running') {
    const known: KnownHost = {
      hostInstanceId: host.status.hostInstanceId,
      processId: host.status.processId,
    }
    return known
  }
  if (host.state === 'upgrade-pending') {
    const known: KnownHost = { hostInstanceId: host.hostInstanceId }
    return known
  }
  const record = await dependencies.kill.readProcessRecord().catch(() => null)
  const hostInstanceId = host.hostInstanceId ?? record?.hostInstanceId
  const known: KnownHost = {
    ...(hostInstanceId === undefined ? {} : { hostInstanceId }),
    ...(record ? { processId: record.processId } : {}),
  }
  return known
}

function describeError(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

/** The new Host's lookup, or `unknown` when it does not answer its status. */
async function hostUserLookup(dependencies: SessionHostRestartDependencies) {
  const host = await dependencies.inspect().catch(() => null)
  return host?.state === 'running' ? host.status.userLookup : 'unknown'
}

/**
 * Asks the Host to stop for the restart. A Host that does not answer is not waited for: the
 * request still reaches one that is only busy, and the 20 seconds run from now. A Host that refused
 * was never asked to stop its Runs, so it is not ended: the refusal reaches the caller.
 */
async function requestStop(
  host: Exclude<InspectedSessionHost, { state: 'not-running' }>,
  known: KnownHost,
  dependencies: SessionHostRestartDependencies,
) {
  const fallback: StoppingHost = {
    hostInstanceId: known.hostInstanceId ?? '',
    ...(known.processId === undefined ? {} : { processId: known.processId }),
  }
  // An older Host is already handing over and has no restart stop.
  if (host.state === 'upgrade-pending') return fallback
  if (host.state === 'unresponsive') {
    void dependencies.requestStop().catch(() => undefined)
    return fallback
  }
  try {
    return await dependencies.requestStop()
  } catch (error) {
    if (dependencies.isHostGone(error)) return null
    if (dependencies.isUnanswered(error)) return fallback
    throw error
  }
}

/** Waits for a service Host that systemd restarted to answer as a new instance. */
async function waitForServiceHost(
  previousHostInstanceId: string | null,
  dependencies: SessionHostRestartDependencies,
) {
  const deadline = dependencies.now() + SERVICE_HOST_ANSWER_WAIT_MS
  while (dependencies.now() < deadline) {
    const host = await dependencies.inspect().catch(() => null)
    if (host?.state === 'running' && host.status.hostInstanceId !== previousHostInstanceId) {
      return host.status.hostInstanceId
    }
    await dependencies.wait(SERVICE_HOST_POLL_INTERVAL_MS)
  }
  throw new Error('The Session Host service did not answer after systemd restarted it.')
}

/** Ends the stopping Host: waits for it, then kills it with proof, or lets systemd do both. */
async function endStoppingHost(
  stopping: StoppingHost | null,
  known: KnownHost,
  dependencies: SessionHostRestartDependencies,
) {
  if (stopping === null) return { state: 'exited', killed: false } as const
  const { probe, processExists } = dependencies.release
  const waited = await waitForStoppedHost(
    stopping,
    {
      // Without its instance id, only silence tells that the Host exited, never a new answer.
      probe:
        stopping.hostInstanceId === ''
          ? async () => {
              const answer = await probe()
              return answer.state === 'running' ? { ...answer, hostInstanceId: '' } : answer
            }
          : probe,
      processExists,
      now: dependencies.now,
      wait: dependencies.wait,
    },
    dependencies.now() + SESSION_HOST_RESTART_EXIT_WAIT_MS,
  )
  // A service Host is systemd's to stop and start; killing it here would race systemd's restart.
  if (waited !== 'timed-out' || dependencies.restartService) {
    return { state: 'exited', killed: false } as const
  }
  return killRecordedSessionHost(
    { ...known, ...(stopping.processId === undefined ? {} : { processId: stopping.processId }) },
    {
      ...dependencies.kill,
      processExists: dependencies.release.processExists,
      now: dependencies.now,
      wait: dependencies.wait,
    },
  )
}

async function startFreshHost(
  previousHostInstanceId: string | null,
  dependencies: SessionHostRestartDependencies,
) {
  if (!dependencies.restartService) return dependencies.start()
  const failure = await dependencies.restartService()
  if (failure !== undefined) throw new Error(failure)
  return waitForServiceHost(previousHostInstanceId, dependencies)
}

/** No Host runs: start one, unless a systemd service runs it, which `startFreshHost` restarts. */
async function startWhenNoneRuns(dependencies: SessionHostRestartDependencies) {
  try {
    const hostInstanceId = await dependencies.start()
    return {
      state: 'started',
      hostInstanceId,
      hostUserLookup: await hostUserLookup(dependencies),
    } satisfies SessionHostRestartOutcome
  } catch (error) {
    return {
      state: 'start-failed',
      detail: describeError(error),
    } satisfies SessionHostRestartOutcome
  }
}

/** After the old Host is gone: a new instance must answer. */
async function replaceHost(
  previousHostInstanceId: string | null,
  ended: { readonly killed: boolean },
  stoppedRuns: number | null,
  dependencies: SessionHostRestartDependencies,
) {
  let hostInstanceId: string
  try {
    hostInstanceId = await startFreshHost(previousHostInstanceId, dependencies)
  } catch (error) {
    return {
      state: 'start-failed',
      detail: describeError(error),
    } satisfies SessionHostRestartOutcome
  }
  if (hostInstanceId === previousHostInstanceId) {
    return { state: 'not-replaced', hostInstanceId } satisfies SessionHostRestartOutcome
  }
  return {
    state: 'restarted',
    previousHostInstanceId,
    hostInstanceId,
    killed: ended.killed,
    stoppedRuns,
    hostUserLookup: await hostUserLookup(dependencies),
  } satisfies SessionHostRestartOutcome
}

/**
 * The Runs a restart of `host` stops. A Host of another version is already handing over and is sent
 * no stop: only a kill, which needs its process record, would stop its Runs.
 */
async function runsToStop(
  host: InspectedSessionHost,
  dependencies: SessionHostRestartDependencies,
) {
  if (host.state === 'not-running') return 0
  if (host.state === 'running') return host.status.activeRuns
  if (host.state === 'unresponsive') return null
  const record = await dependencies.kill.readProcessRecord().catch(() => null)
  return record ? host.blockingRuns : 0
}

/**
 * The Host to restart, once the person agreed to stop its active Runs. The question can stay open
 * while another client replaces the Host, so a different Host that answers after a yes is asked
 * about anew: nobody agreed to stop its Runs.
 */
async function askAboutRuns(
  host: InspectedSessionHost,
  dependencies: SessionHostRestartDependencies,
): Promise<{
  readonly agreed: boolean
  readonly host: InspectedSessionHost
  readonly activeRuns: number | null
}> {
  const activeRuns = await runsToStop(host, dependencies)
  if (activeRuns === 0) return { agreed: true, host, activeRuns }
  if (!(await dependencies.confirmRuns(activeRuns))) return { agreed: false, host, activeRuns }
  if (host.state !== 'running') return { agreed: true, host, activeRuns }
  const current = await dependencies.inspect()
  const replaced =
    current.state === 'running' && current.status.hostInstanceId !== host.status.hostInstanceId
  return replaced ? askAboutRuns(current, dependencies) : { agreed: true, host, activeRuns }
}

/**
 * Restarts the Session Host. Every way it can end is an outcome; only what `inspect` and
 * `confirmRuns` throw and a refused stop, such as a refused credential or no terminal to ask on, reach
 * the caller.
 */
export async function restartSessionHost(dependencies: SessionHostRestartDependencies) {
  if ((await dependencies.lookUpOwnUser()) === 'failed') {
    return { state: 'own-login-ended' } satisfies SessionHostRestartOutcome
  }
  const { agreed, host, activeRuns } = await askAboutRuns(
    await dependencies.inspect(),
    dependencies,
  )
  if (!agreed) return { state: 'cancelled', activeRuns } satisfies SessionHostRestartOutcome
  if (host.state === 'not-running' && !dependencies.restartService) {
    return startWhenNoneRuns(dependencies)
  }
  const running = host.state === 'not-running' ? null : host
  const known = running ? await knownHostOf(running, dependencies) : {}
  const stopping = running ? await requestStop(running, known, dependencies) : null
  const ended = await endStoppingHost(stopping, known, dependencies)
  if (ended.state === 'refused') {
    return { state: 'kill-refused', reason: ended.reason } satisfies SessionHostRestartOutcome
  }
  if (ended.state === 'still-running') {
    return {
      state: 'still-running',
      processId: ended.processId,
    } satisfies SessionHostRestartOutcome
  }
  return replaceHost(known.hostInstanceId ?? null, ended, activeRuns, dependencies)
}
