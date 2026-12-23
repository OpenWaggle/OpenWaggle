import * as Effect from 'effect/Effect'
import { CliError } from '../../cli-error'
import { hostStopped } from './host-stop'
import { linuxInstallPaths } from './linux-install-paths'
import {
  detectSystemdUserManager,
  type ServerSystem,
  SYSTEMD_SERVICE_NAME,
} from './systemd-service'

/*
 * How `openwaggle update` stops the standalone Host before it moves `current`, starts the new
 * version after, and checks that it answers (ADR 0047, ADR 0095).
 */

const MS_PER_SECOND = 1_000
/** Exceeds `TimeoutStopSec=35` on the unit, as `openwaggle setup` waits for it. */
const SYSTEMCTL_RESTART_TIMEOUT_MS = 45 * MS_PER_SECOND
const LAUNCHER_COMMAND_TIMEOUT_MS = 60 * MS_PER_SECOND
/** A Host may migrate its database on its first start: up to 60 s, as `openwaggle setup` waits. */
const HEALTH_CHECK_TIMEOUT_MS = 60 * MS_PER_SECOND
const HEALTH_CHECK_INTERVAL_MS = 500

/** How the Host runs after the update: as the boot service, or started on demand. */
export type HostStartMode = 'service' | 'on-demand'

/** What `openwaggle status --json` of a version said about the Session Host. */
export interface HostObservation {
  readonly version?: string
  readonly state?: string
  readonly hostInstanceId?: string
  readonly detail?: string
}

const STOP_REFUSALS: Readonly<
  Record<string, { readonly kind: CliError['kind']; readonly reason: string }>
> = {
  cancelled: { kind: 'conflict', reason: 'agent runs are still working' },
  'desktop-open': { kind: 'conflict', reason: 'the OpenWaggle desktop app is open' },
  replaced: { kind: 'conflict', reason: 'another OpenWaggle process restarted it' },
  'timed-out': { kind: 'timeout', reason: 'it did not stop in time' },
  refused: { kind: 'internal', reason: 'it refused to stop' },
}

/**
 * Stops the Host the way an update does (`host stop --update`, with `--if-idle` when nobody can
 * answer its question about active agent runs). A Host that did not stop fails the update before
 * `current` moves, with the reason and the exit code `host stop --update` gives for it.
 */
export async function stopHostBeforeSwap(input: {
  readonly stopHost: (options: { readonly ifIdle: boolean }) => Promise<string>
  readonly ifIdle: boolean
}) {
  const state = await input
    .stopHost({ ifIdle: input.ifIdle })
    .catch((error: unknown) => `error: ${error instanceof Error ? error.message : String(error)}`)
  if (hostStopped(state)) return
  const refusal = STOP_REFUSALS[state] ?? {
    kind: 'internal',
    reason: `it could not be stopped (${state})`,
  }
  throw new CliError(
    refusal.kind,
    `The Session Host kept running because ${refusal.reason}, so OpenWaggle was not updated. Run openwaggle update again once no agent runs are active${input.ifIdle ? ', or without --yes to choose what happens to them' : ''}.`,
  )
}

/** Whether `openwaggle-host.service` is installed and enabled, so the update restarts it. */
export function serviceRunsHost(system: ServerSystem) {
  return Effect.gen(function* () {
    if (!(yield* system.exists(linuxInstallPaths(system).systemdUnitPath))) return false
    if (!(yield* detectSystemdUserManager(system))) return false
    const enabled = yield* system.exec('systemctl', [
      '--user',
      'is-enabled',
      '--quiet',
      SYSTEMD_SERVICE_NAME,
    ])
    return enabled.exitCode === 0
  })
}

function commandDetail(outcome: { readonly exitCode: number; readonly stderr: string }) {
  return outcome.stderr.trim() || `exit code ${String(outcome.exitCode)}`
}

/**
 * Starts the Host of the version `current` names: the boot service restarts it, or that
 * version's own `openwaggle host start` starts it on demand. Returns what failed, if anything.
 */
export function startHost(system: ServerSystem, mode: HostStartMode, launcher: string) {
  return Effect.gen(function* () {
    if (mode === 'service') {
      const restarted = yield* system.exec(
        'systemctl',
        ['--user', 'restart', SYSTEMD_SERVICE_NAME],
        { timeoutMs: SYSTEMCTL_RESTART_TIMEOUT_MS },
      )
      return restarted.exitCode === 0
        ? undefined
        : `systemctl --user restart ${SYSTEMD_SERVICE_NAME} failed: ${commandDetail(restarted)}`
    }
    const started = yield* system.exec(launcher, ['host', 'start', '--json'], {
      timeoutMs: LAUNCHER_COMMAND_TIMEOUT_MS,
    })
    return started.exitCode === 0
      ? undefined
      : `openwaggle host start failed: ${commandDetail(started)}`
  })
}

/**
 * Stops a Host this update started on demand, before `current` moves back. Returns what failed,
 * if anything.
 */
export function stopStartedHost(system: ServerSystem, launcher: string) {
  return system
    .exec(launcher, ['host', 'stop', '--wait', '--json'], {
      timeoutMs: LAUNCHER_COMMAND_TIMEOUT_MS,
    })
    .pipe(
      Effect.map((outcome) =>
        outcome.exitCode === 0
          ? undefined
          : `openwaggle host stop failed: ${commandDetail(outcome)}`,
      ),
    )
}

function field(value: unknown, key: string) {
  if (typeof value !== 'object' || value === null) return undefined
  const found: unknown = Reflect.get(value, key)
  return found
}

function stringOf(value: unknown) {
  return typeof value === 'string' ? value : undefined
}

/** What one `openwaggle status --json` run of `launcher` reports. */
export function observeHost(system: ServerSystem, launcher: string, timeoutMs: number) {
  return Effect.gen(function* () {
    const outcome = yield* system.exec(launcher, ['status', '--json'], { timeoutMs })
    if (outcome.exitCode !== 0) {
      return {
        detail: `openwaggle status exited with ${commandDetail(outcome)}`,
      } satisfies HostObservation
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(outcome.stdout)
    } catch {
      return { detail: 'openwaggle status --json printed no JSON' } satisfies HostObservation
    }
    const result = field(parsed, 'result')
    const host = field(result, 'host')
    const version = stringOf(field(result, 'version'))
    const state = stringOf(field(host, 'state'))
    const hostInstanceId = stringOf(field(host, 'hostInstanceId'))
    return {
      ...(version === undefined ? {} : { version }),
      ...(state === undefined ? {} : { state }),
      ...(hostInstanceId === undefined ? {} : { hostInstanceId }),
    } satisfies HostObservation
  })
}

/** The clock the health check reads and sleeps on; a fake in tests. */
export interface HealthClock {
  readonly now: () => number
  readonly wait: (ms: number) => Promise<void>
}

/**
 * Waits until `launcher`'s `openwaggle status` answers with `version` and a running Host that is
 * not the one the update stopped, for at most `HEALTH_CHECK_TIMEOUT_MS`. Each status run may take
 * only the time left, so one that hangs cannot stretch the wait. Returns the last observation.
 */
export async function waitForHealthyHost(input: {
  readonly system: ServerSystem
  readonly launcher: string
  readonly version: string
  readonly stoppedHostInstanceId: string | null
  readonly clock: HealthClock
}) {
  const deadline = input.clock.now() + HEALTH_CHECK_TIMEOUT_MS
  const remaining = () => deadline - input.clock.now()
  let last: HostObservation = {}
  while (remaining() > 0) {
    const timeoutMs = Math.min(remaining(), LAUNCHER_COMMAND_TIMEOUT_MS)
    last = await Effect.runPromise(observeHost(input.system, input.launcher, timeoutMs))
    const fresh =
      input.stoppedHostInstanceId === null || last.hostInstanceId !== input.stoppedHostInstanceId
    if (last.version === input.version && last.state === 'running' && fresh) {
      return { healthy: true, observation: last }
    }
    const pause = Math.min(HEALTH_CHECK_INTERVAL_MS, remaining())
    if (pause > 0) await input.clock.wait(pause)
  }
  return { healthy: false, observation: last }
}

/** One line on why the new version failed its health check. */
export function describeUnhealthy(observation: HostObservation, version: string) {
  if (observation.detail) return observation.detail
  if (observation.version !== undefined && observation.version !== version) {
    return `openwaggle status reported version ${observation.version}`
  }
  return `the Session Host was ${observation.state ?? 'not answering'}`
}

/** Starts the Host of the version `current` names and waits for it to answer. */
export async function startAndCheck(input: {
  readonly system: ServerSystem
  readonly mode: HostStartMode
  readonly launcher: string
  readonly version: string
  readonly stoppedHostInstanceId: string | null
  readonly clock: HealthClock
}) {
  const startFailure = await Effect.runPromise(startHost(input.system, input.mode, input.launcher))
  if (startFailure) return { healthy: false, observation: { detail: startFailure } }
  return waitForHealthyHost(input)
}
