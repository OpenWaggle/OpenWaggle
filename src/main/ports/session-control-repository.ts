import type { RunId } from '@shared/types/brand'
import type {
  SessionControlMutationOutcome,
  SessionTargetedControlMutationRequest,
} from '@shared/types/session-control'
import { Context, type Effect } from 'effect'
import type { SessionControlSessionState } from '../domain/session-control/message-aggregate'
import type { SessionControlRepositoryError } from '../errors'

export type SessionControlMutationDecision =
  | {
      readonly accepted: true
      readonly state: SessionControlSessionState
      readonly outcome: SessionControlMutationOutcome
    }
  | {
      readonly accepted: false
      readonly outcome: SessionControlMutationOutcome
    }

export interface ExecuteSessionControlMutationInput {
  readonly callerId: string
  readonly request: SessionTargetedControlMutationRequest
  readonly hostRunCeiling?: number
  readonly decide: (state: SessionControlSessionState) => SessionControlMutationDecision
  /**
   * The Run id an accepted queue change uses when it lets an idle queue deliver (see
   * `deliverIdleQueueHead`). Without it the queue is left as decided.
   */
  readonly nextRunId?: RunId
  /** Adjusts a replayed outcome to the current state, e.g. to refuse a hold that no longer exists. */
  readonly validateReplay?: (
    outcome: SessionControlMutationOutcome,
    state: SessionControlSessionState,
  ) => SessionControlMutationOutcome
}

export interface ExecuteSessionControlMutationResult {
  readonly replayed: boolean
  readonly outcome: SessionControlMutationOutcome
}

export interface SessionControlRepositoryShape {
  readonly executeMutation: (
    input: ExecuteSessionControlMutationInput,
  ) => Effect.Effect<ExecuteSessionControlMutationResult, SessionControlRepositoryError>
}

export class SessionControlRepository extends Context.Service<
  SessionControlRepository,
  SessionControlRepositoryShape
>()('@openwaggle/SessionControlRepository') {}
