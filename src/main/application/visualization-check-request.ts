import type { AgentAuthorizationMode } from '@shared/types/agent-authorization'
import type { SessionId } from '@shared/types/brand'
import type { VisualizationCheckFollowUpMarker } from '@shared/types/visualization-check'
import { extractInlineVisualizationReferences } from '@shared/utils/inline-visualization'
import * as Effect from 'effect/Effect'
import type { SessionControlRunIntent } from '../domain/session-control/message-aggregate'
import type { SessionControlRunExecutionResult } from '../ports/session-control-run-executor'

/**
 * Asking the Host to check a settled Run's visualizations (`visualization-check-after-run.ts`).
 * Kept apart from the check itself, which queues a Follow-up through Session Control, so Run
 * coordination can ask without importing that module.
 */
export interface VisualizationCheckRequest {
  readonly sessionId: SessionId
  /** The Run whose reply is checked. */
  readonly runId: string
  /** Whom the Run acted for: the automatic fix Follow-up acts for them too. */
  readonly callerId: string
  /** The Run's narrowing mode, if it had one: the fix Follow-up cannot carry it, so none is queued. */
  readonly runAuthorizationOverride?: AgentAuthorizationMode
  /** The Run's final reply, when it completed. */
  readonly finalResponse?: string
  /**
   * Set when the settled Run was itself an automatic fix: the sources it was asked to fix, and its
   * round. The chain stops at the round limit, and the sources' "Fixing…" status ends with the Run.
   */
  readonly fixRun?: VisualizationCheckFollowUpMarker
}

let installedHandler: ((request: VisualizationCheckRequest) => void) | null = null

/** The Session Host installs the handler that runs the checks (`visualization-check-installer.ts`). */
export function installVisualizationCheckHandler(
  handler: (request: VisualizationCheckRequest) => void,
) {
  installedHandler = handler
  return () => {
    if (installedHandler === handler) installedHandler = null
  }
}

/**
 * Asks for the check a settled Run calls for: its reply's visualizations, when it completed with
 * one, and the end of the "Fixing…" of the sources it was asked to fix, whatever its outcome.
 */
export function requestVisualizationCheckForRun(input: {
  readonly sessionId: SessionId
  readonly runId: string
  readonly intent: Pick<
    SessionControlRunIntent,
    'callerId' | 'runAuthorizationOverride' | 'visualizationCheck'
  >
  readonly execution: Pick<SessionControlRunExecutionResult, 'terminalStatus' | 'finalResponse'>
}) {
  const { intent, execution } = input
  return requestVisualizationCheck({
    sessionId: input.sessionId,
    runId: input.runId,
    callerId: intent.callerId,
    ...(intent.runAuthorizationOverride
      ? { runAuthorizationOverride: intent.runAuthorizationOverride }
      : {}),
    ...(execution.terminalStatus === 'completed' && execution.finalResponse
      ? { finalResponse: execution.finalResponse }
      : {}),
    ...(intent.visualizationCheck ? { fixRun: intent.visualizationCheck } : {}),
  })
}

/**
 * Ask the Host to check the visualizations `request.finalResponse` references. Never blocks and
 * never fails: a Run that referenced none and fixed nothing asks for nothing.
 */
export function requestVisualizationCheck(request: VisualizationCheckRequest) {
  return Effect.sync(() => {
    const references =
      request.finalResponse === undefined
        ? 0
        : extractInlineVisualizationReferences(request.finalResponse).length
    if (references === 0 && request.fixRun === undefined) return
    installedHandler?.(request)
  })
}
