import type { UserLookupResult } from '@shared/domain/stale-session-host'
import type { LocalHostCommandPayload, LocalHostCommandResult } from '@shared/types/local-host'
import { LOCAL_HOST_CONTRACT_VERSION } from '@shared/types/local-host'
import type { LocalSessionCallerIdentity } from '@shared/types/local-session-profile'
import type { SessionHostDrainOptions } from '../application/session-host-liveness'
import { LocalSessionCommandAuthorizationError } from '../errors'

const DESKTOP_APP_CALLER_ID = 'gui:local-user'

/**
 * How long the Host drains when it stops for an update (ADR 0047). Installing an update has
 * already let Runs finish or asked the user, so this bounds the rest: a Run still active is
 * interrupted, and a running Action, CLI wait or export ends with the Host. A restart's stop has
 * the same deadline (ADR 0110).
 */
export const UPDATE_HOST_STOP_DEADLINE_MS = 10_000

type StopRequest = Extract<LocalHostCommandPayload['request'], { readonly operation: 'stop' }>

/** The local user: their own CLI (`local-user:`) or the desktop app. Profiles and agents never. */
function localUserCaller(caller: LocalSessionCallerIdentity) {
  if (caller.profileAuthority) {
    throw new LocalSessionCommandAuthorizationError({ code: 'capability_denied' })
  }
  const isDesktopApp = caller.callerId === DESKTOP_APP_CALLER_ID
  if (!isDesktopApp && !caller.callerId.startsWith('local-user:')) {
    throw new LocalSessionCommandAuthorizationError({ code: 'capability_denied' })
  }
  return { isDesktopApp }
}

/**
 * Only the local user may stop the Host: the CLI, and the desktop app or an installer when an
 * update installs or the person restarts the Host. Named profiles and agents may not. The desktop
 * app only stops it for an update or a restart.
 */
function hostStopOptions(caller: LocalSessionCallerIdentity, request: StopRequest) {
  const { isDesktopApp } = localUserCaller(caller)
  if (isDesktopApp && request.purpose === undefined) {
    throw new LocalSessionCommandAuthorizationError({ code: 'capability_denied' })
  }
  return request.purpose === undefined ? {} : { deadlineMs: UPDATE_HOST_STOP_DEADLINE_MS }
}

export interface LocalHostCommandInput {
  readonly caller: LocalSessionCallerIdentity
  readonly payload: LocalHostCommandPayload
  readonly countBlockingRuns: () => Promise<number>
  readonly requestHostStop: (options: SessionHostDrainOptions) => {
    readonly hostInstanceId: string
    readonly runningActions: number
  }
  /** What the Host's `status` reads: its own lookup, its running Actions and whether it drains. */
  readonly readHostState?: () => {
    readonly hostInstanceId: string
    readonly runningActions: number
    readonly draining: boolean
  }
  readonly lookUpHostUser?: () => Promise<UserLookupResult>
  /**
   * Interrupts every active Run as the restart (`local-user:host-restart`), once the drain has
   * started, so no Worker update or queued Follow-up starts a Run in its place.
   */
  readonly interruptRunsForRestart?: () => Promise<void>
  readonly processId?: number
}

async function hostStatus(input: LocalHostCommandInput) {
  localUserCaller(input.caller)
  if (!input.readHostState || input.processId === undefined) {
    throw new Error('This Session Host cannot report its status.')
  }
  const state = input.readHostState()
  const [userLookup, activeRuns] = await Promise.all([
    input.lookUpHostUser?.() ?? Promise.resolve<UserLookupResult>('unknown'),
    input.countBlockingRuns().catch(() => null),
  ])
  return {
    contract: 'local-host-v1',
    response: {
      contractVersion: LOCAL_HOST_CONTRACT_VERSION,
      operation: 'status',
      hostInstanceId: state.hostInstanceId,
      processId: input.processId,
      userLookup,
      activeRuns,
      runningActions: state.runningActions,
      draining: state.draining,
    },
  } satisfies LocalHostCommandResult
}

/**
 * The Session Host's own commands. `stop` stops it gracefully: it stops accepting new work at once
 * and exits when its active Runs, exports, and other owned work have finished; an update or a
 * restart bounds that with a deadline, and a restart interrupts its Runs at once. Connected
 * clients such as the desktop app reconnect by starting a new Host. `status` says whether a
 * process the Host starts can still look up its user (ADR 0110), and is answered while it drains.
 */
export async function dispatchLocalHostCommand(input: LocalHostCommandInput) {
  const { request } = input.payload
  if (request.operation === 'status') return hostStatus(input)
  const options = hostStopOptions(input.caller, request)
  // Stop first, so no Run can be admitted between the count and the drain. The count only
  // informs the reply; failing to read it must not cancel the stop.
  const stopping = input.requestHostStop(options)
  const blockingRuns = await input.countBlockingRuns().catch(() => null)
  // Not awaited: the stop answers at once, and a Run that cannot be stopped ends at the deadline.
  if (request.purpose === 'restart') void input.interruptRunsForRestart?.().catch(() => undefined)
  return {
    contract: 'local-host-v1',
    response: {
      contractVersion: LOCAL_HOST_CONTRACT_VERSION,
      operation: 'stop',
      hostInstanceId: stopping.hostInstanceId,
      blockingRuns,
      blockingActions: stopping.runningActions,
      ...(request.purpose !== undefined && input.processId !== undefined
        ? { processId: input.processId }
        : {}),
    },
  } satisfies LocalHostCommandResult
}
