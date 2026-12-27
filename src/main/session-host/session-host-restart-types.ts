/** What a Session Host restart (`session-host-restart.ts`, ADR 0109) finds and how it can end. */
import type { UserLookupResult } from '@shared/domain/stale-session-host'
import type { SessionHostKillRefusal } from './session-host-kill'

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
