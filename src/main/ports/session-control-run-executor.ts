import type { RunId, SessionId } from '@shared/types/brand'
import { Context, type Effect } from 'effect'
import type { SessionControlRunIntent } from '../domain/session-control/message-aggregate'
import type { SessionControlTerminalRunStatus } from './session-control-run-lifecycle-repository'

export interface SessionControlRunExecutionInput {
  readonly sessionId: SessionId
  readonly runId: RunId
  readonly intent: SessionControlRunIntent
  readonly controller: AbortController
}

export interface SessionControlRunExecutionResult {
  readonly terminalStatus: SessionControlTerminalRunStatus
  /** When the Run's terminal `agent_end` was published, if one was. */
  readonly terminalEventAt?: number
  /** A failure found after the Run's terminal event said it ended cleanly (it failed to save). */
  readonly failure?: { readonly code: string }
  readonly finalResponse?: string
}

/**
 * A Run refused before it reached Pi (its authority, model, Pi session file or project config),
 * already shown to the person as the Run's error. Not a Host defect, so it is not reported.
 */
export class RunStartRefused extends Error {
  override readonly name = 'RunStartRefused'

  constructor(reason: unknown) {
    super(reason instanceof Error ? reason.message : String(reason), { cause: reason })
  }
}

export interface SessionControlRunExecutorShape {
  readonly execute: (
    input: SessionControlRunExecutionInput,
  ) => Effect.Effect<SessionControlRunExecutionResult, Error>
}

export class SessionControlRunExecutor extends Context.Service<
  SessionControlRunExecutor,
  SessionControlRunExecutorShape
>()('@openwaggle/SessionControlRunExecutor') {}
