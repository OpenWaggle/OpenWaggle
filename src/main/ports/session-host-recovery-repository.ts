import { Context, type Effect } from 'effect'
import type { SessionHostRecoveryRepositoryError } from '../errors'

export interface SessionHostRecoveryResult {
  readonly interruptedRunIds: readonly string[]
  readonly affectedSessionIds: readonly string[]
  /**
   * Parents to wake about Worker Runs the Host lost, once the wake can run: each lost Run was
   * recent enough (ADR 0030, amended 2026-12-14).
   */
  readonly lostWorkerWakeParentIds?: readonly string[]
  readonly deniedAuthorizationRequestIds: readonly string[]
  readonly recoveredOperationIds: readonly string[]
  readonly pendingHandoffs: readonly {
    readonly operationId: string
    readonly callerId: string
    readonly idempotencyKey: string
    readonly requestJson: string
  }[]
  readonly pendingWorktreeRemovals: readonly {
    readonly resourceId: string
    readonly workingPath: string
    readonly createdReservation: boolean
  }[]
}

export interface SessionHostRecoveryRepositoryShape {
  readonly recoverAfterHostLoss: (
    now: number,
  ) => Effect.Effect<SessionHostRecoveryResult, SessionHostRecoveryRepositoryError>
}

export class SessionHostRecoveryRepository extends Context.Service<
  SessionHostRecoveryRepository,
  SessionHostRecoveryRepositoryShape
>()('@openwaggle/SessionHostRecoveryRepository') {}
