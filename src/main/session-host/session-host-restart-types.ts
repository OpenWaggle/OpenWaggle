/** What a Session Host restart (`session-host-restart.ts`, ADR 0110) finds and how it can end. */
import type { UserLookupResult } from '@shared/domain/stale-session-host'
import type { SessionHostKillDependencies, SessionHostKillRefusal } from './session-host-kill'
import type { SessionHostReleaseDependencies, StoppingHost } from './session-host-update-release'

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

/** How a client looks at, asks, ends and starts Hosts. */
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
