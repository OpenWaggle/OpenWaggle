/** What holds a Session Host open, and how a drain reports it (ADR 0057). */

export const SESSION_HOST_LIVENESS_KINDS = [
  'client',
  'run',
  'action-run',
  'follow-up-delivery',
  'semantic-preparation',
  'export',
  'wait',
  'subscription',
  'operation',
  'scheduled-task',
  // Terminals the Host keeps after the last desktop app left without quitting (ADR 0079).
  'terminal',
  // The desktop app's poll and heartbeat that keep its desktop-service lease (ADR 0079).
  'desktop-lease',
  // A Host a service manager runs, which stays up while idle until it is stopped (ADR 0095).
  'service',
] as const

export type SessionHostLivenessKind = (typeof SESSION_HOST_LIVENESS_KINDS)[number]

const IDLE_NEUTRAL_KINDS = ['semantic-preparation', 'scheduled-task', 'service'] as const
const DRAIN_NEUTRAL_KINDS = [
  'client',
  'subscription',
  'scheduled-task',
  'terminal',
  // The app keeps serving a Run the drain waits for, but its lease is no work of the Host's own.
  'desktop-lease',
  'service',
] as const

/**
 * Background maintenance that polls on its own schedule. It holds the Host open while it works but
 * is not activity: the idle grace keeps counting from the last real work, or a poll every few
 * seconds would keep an idle Host alive forever.
 */
export const IDLE_CLOCK_NEUTRAL_KINDS = new Set<SessionHostLivenessKind>(IDLE_NEUTRAL_KINDS)

/** Holds that keep an idle Host running but never hold up a drain (ADR 0057). */
export const NON_BLOCKING_DRAIN_KINDS = new Set<SessionHostLivenessKind>(DRAIN_NEUTRAL_KINDS)
export type SessionHostDrainReason = 'recovery' | 'upgrade' | 'stop'

/** A liveness owner kind and how many it holds. */
export interface SessionHostLivenessHold {
  readonly kind: SessionHostLivenessKind
  readonly count: number
}

/** A drain step, so a Host log shows who asked it to stop and what it still waits for. */
export type SessionHostDrainObservation =
  | {
      readonly step: 'requested'
      readonly reason: SessionHostDrainReason
      readonly deadlineMs: number | null
      readonly holds: readonly SessionHostLivenessHold[]
    }
  | {
      readonly step: 'stopping'
      readonly reason: SessionHostDrainReason | null
      readonly holds: readonly SessionHostLivenessHold[]
    }
