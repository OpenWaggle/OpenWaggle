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
  type SessionHostKillRefusal,
} from './session-host-kill'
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

/** What the Host said about itself in `local-host-v1` status. */
export interface SessionHostStatus {
  readonly hostInstanceId: string
  readonly processId: number
  readonly userLookup: UserLookupResult
  readonly activeRuns: number | null
  readonly runningActions: number
}

/** What a restart found before it acted. */
export type InspectedSessionHost =
  | { readonly state: 'not-running' }
  | { readonly state: 'running'; readonly status: SessionHostStatus }
  /** An older Host handing over to this version; it answers nothing else meanwhile. */
  | {
      readonly state: 'upgrade-pending'
      readonly hostInstanceId: string
      readonly blockingRuns: number
    }
  /** It accepts connections but did not answer in time: its Runs are unknown. */
  | { readonly state: 'unresponsive'; readonly hostInstanceId?: string }

export type SessionHostRestartOutcome =
  /** The old Host is gone and a new instance answers. */
  | {
      readonly state: 'restarted'
      readonly previousHostInstanceId: string | null
      readonly hostInstanceId: string
      /** The old Host was killed after it did not exit in time. */
      readonly killed: boolean
      /** Active Runs the restart stopped; `null` when they could not be counted. */
      readonly stoppedRuns: number | null
      readonly hostUserLookup: UserLookupResult
    }
  /** No Host was running; one was started. */
  | {
      readonly state: 'started'
      readonly hostInstanceId: string
      readonly hostUserLookup: UserLookupResult
    }
  | { readonly state: 'cancelled'; readonly activeRuns: number | null }
  /** The client runs in a shell of an ended login, so a Host it started would be stale. */
  | { readonly state: 'own-login-ended' }
  /** The Host did not exit and could not be proven to be this profile's Host. */
  | { readonly state: 'kill-refused'; readonly reason: SessionHostKillRefusal }
  | { readonly state: 'still-running'; readonly processId: number }
  /** The Host that answers afterwards is still the old instance. */
  | { readonly state: 'not-replaced'; readonly hostInstanceId: string }
  | { readonly state: 'start-failed'; readonly detail: string }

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
  readonly release: Pick<SessionHostReleaseDependencies, 'probe' | 'processExists'>
  readonly kill: Omit<SessionHostKillDependencies, 'now' | 'wait' | 'processExists'>
  /** Starts a Host, or attaches to one another client started; returns its instance id. */
  readonly start: () => Promise<string>
  /** Restarts the systemd user service that runs the Host; present only when one does. */
  readonly restartService?: () => Promise<string | undefined>
  readonly now: () => number
  readonly wait: (milliseconds: number) => Promise<void>
}

function activeRunsOf(host: Exclude<InspectedSessionHost, { state: 'not-running' }>) {
  if (host.state === 'running') return host.status.activeRuns
  return host.state === 'upgrade-pending' ? host.blockingRuns : null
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
 * request still reaches one that is only busy, and the 20 seconds run from now.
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
    return fallback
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
 * Restarts the Session Host. Every way it can end is an outcome; only what `inspect` and
 * `confirmRuns` throw, such as a refused credential or no terminal to ask on, reaches the caller.
 */
export async function restartSessionHost(dependencies: SessionHostRestartDependencies) {
  if ((await dependencies.lookUpOwnUser()) === 'failed') {
    return { state: 'own-login-ended' } satisfies SessionHostRestartOutcome
  }
  const host = await dependencies.inspect()
  if (host.state === 'not-running' && !dependencies.restartService) {
    return startWhenNoneRuns(dependencies)
  }
  const running = host.state === 'not-running' ? null : host
  const activeRuns = running ? activeRunsOf(running) : 0
  if (activeRuns !== 0 && !(await dependencies.confirmRuns(activeRuns))) {
    return { state: 'cancelled', activeRuns } satisfies SessionHostRestartOutcome
  }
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
