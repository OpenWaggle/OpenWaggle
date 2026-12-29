import { matchBy } from '@openwaggle/ts-match'
import {
  MAX_INLINE_VISUALIZATION_OUTCOME_ERRORS,
  MAX_INLINE_VISUALIZATION_OUTCOME_IDENTIFIER_LENGTH,
  MAX_INLINE_VISUALIZATION_OUTCOME_TEXT_LENGTH,
  MAX_INLINE_VISUALIZATION_PATH_LENGTH,
} from '@shared/constants/inline-visualization'
import type { Message } from '@shared/types/agent'
import type { SessionId } from '@shared/types/brand'
import type {
  InlineVisualizationFrameEndReason,
  InlineVisualizationFrameError,
  InlineVisualizationOutcomeReport,
  InlineVisualizationUnavailableReason,
} from '@shared/types/inline-visualization'
import { isInlineVisualizationOutcomeReportingEnabled } from '@/shared/lib/inline-visualization-reporting'
import { api } from '@/shared/lib/ipc'
import { subscribeInlineVisualizationDiagnostics } from './inline-visualization-diagnostics'

export interface ActiveSessionForVisualizationReporting {
  readonly id: string
  readonly messages: readonly {
    readonly role: Message['role']
    readonly parts: Message['parts']
    readonly model?: string
  }[]
}

export type VisualizationReportingSessionReader = (
  sessionId: SessionId,
) => ActiveSessionForVisualizationReporting | null

/** The errors one visualization's report keeps; the first ones say what went wrong. */
const MAX_REPORTED_ERRORS = MAX_INLINE_VISUALIZATION_OUTCOME_ERRORS

interface TrackedVisualization {
  readonly sessionId: SessionId
  readonly sourcePath: string
  ready: boolean
  model?: string
  readonly errors: InlineVisualizationFrameError[]
  endReason?: InlineVisualizationFrameEndReason
  unavailableReason?: InlineVisualizationUnavailableReason
  reported: boolean
}

function messageTextOf(message: Pick<Message, 'parts'>) {
  return message.parts.reduce((text, part) => (part.type === 'text' ? text + part.text : text), '')
}

function isReplyNaming(
  message: ActiveSessionForVisualizationReporting['messages'][number],
  quotedPath: string,
) {
  return message.role === 'assistant' && messageTextOf(message).includes(quotedPath)
}

/**
 * The model of the reply that showed a visualization: the physical model of the newest assistant
 * message of that Session whose text names the source's path. Undefined when the Session is not
 * loaded or no reply names it.
 */
function modelOfReply(
  session: ActiveSessionForVisualizationReporting | null,
  sessionId: SessionId,
  sourcePath: string,
) {
  if (session?.id !== sessionId) return undefined
  // The reference is JSON in the reply's text, so a path with backslashes is escaped there.
  const quotedPath = JSON.stringify(sourcePath).slice(1, -1)
  const reply = [...session.messages]
    .reverse()
    .find((message) => isReplyNaming(message, quotedPath))
  return reply?.model
}

/** Main refuses a text over its limit; a report is worth more cut short than refused. */
function capped(text: string, limit: number) {
  return text.length > limit ? text.slice(0, limit) : text
}

/** One error as main accepts it: texts cut to their limits, no key without a value. */
function reportedError(error: InlineVisualizationFrameError) {
  return {
    kind: error.kind,
    phase: error.phase,
    errorType: capped(error.errorType, MAX_INLINE_VISUALIZATION_OUTCOME_IDENTIFIER_LENGTH),
    message: capped(error.message, MAX_INLINE_VISUALIZATION_OUTCOME_TEXT_LENGTH),
    ...(error.line === undefined ? {} : { line: error.line }),
    ...(error.column === undefined ? {} : { column: error.column }),
    ...(error.url === undefined
      ? {}
      : { url: capped(error.url, MAX_INLINE_VISUALIZATION_OUTCOME_TEXT_LENGTH) }),
  } satisfies InlineVisualizationFrameError
}

function outcomeReport(tracked: TrackedVisualization, model: string | undefined) {
  return {
    sessionId: capped(tracked.sessionId, MAX_INLINE_VISUALIZATION_OUTCOME_IDENTIFIER_LENGTH),
    sourcePath: capped(tracked.sourcePath, MAX_INLINE_VISUALIZATION_PATH_LENGTH),
    ready: tracked.ready,
    errors: tracked.errors.map(reportedError),
    ...(model === undefined
      ? {}
      : { model: capped(model, MAX_INLINE_VISUALIZATION_OUTCOME_IDENTIFIER_LENGTH) }),
    ...(tracked.endReason === undefined ? {} : { endReason: tracked.endReason }),
    ...(tracked.unavailableReason === undefined
      ? {}
      : { unavailableReason: tracked.unavailableReason }),
  } satisfies InlineVisualizationOutcomeReport
}

let reportingStarted = false

/** Starts the outcome reporter once per window, only when `main.tsx` enabled it. */
export function ensureInlineVisualizationOutcomeReporting(
  readSession: VisualizationReportingSessionReader,
) {
  if (reportingStarted || !isInlineVisualizationOutcomeReportingEnabled()) return
  reportingStarted = true
  startInlineVisualizationOutcomeReporting(readSession)
}

/**
 * Reports each shown visualization's outcome once, when its frame ends, its source turns out to be
 * unavailable, or it unmounts (ADR 0111). The report goes to the desktop's main process over
 * `visualizations:unregister-frame`, which already exists; main reduces it to a structured
 * `visualization.shown` summary under the Usage statistics setting, and drops the messages.
 * Returns the unsubscribe function.
 */
export function startInlineVisualizationOutcomeReporting(
  readSession: VisualizationReportingSessionReader,
) {
  const tracked = new Map<string, TrackedVisualization>()
  const resolveModel = (visualization: TrackedVisualization) => {
    const model = modelOfReply(
      readSession(visualization.sessionId),
      visualization.sessionId,
      visualization.sourcePath,
    )
    if (model !== undefined) visualization.model = model
    return visualization.model
  }
  const report = (visualization: TrackedVisualization) => {
    if (visualization.reported) return
    visualization.reported = true
    const model = resolveModel(visualization)
    void api
      .unregisterInlineVisualizationFrame({ outcome: outcomeReport(visualization, model) })
      .catch(() => undefined)
  }
  const unsubscribe = subscribeInlineVisualizationDiagnostics((event) => {
    if (event.kind === 'mounted') {
      const visualization: TrackedVisualization = {
        sessionId: event.sessionId,
        sourcePath: event.sourcePath,
        ready: false,
        errors: [],
        reported: false,
      }
      resolveModel(visualization)
      tracked.set(event.instanceId, visualization)
      return
    }
    const visualization = tracked.get(event.instanceId)
    if (event.kind === 'unmounted') tracked.delete(event.instanceId)
    if (!visualization || visualization.reported) return
    matchBy(event, 'kind')
      .with('ready', () => {
        visualization.ready = true
        resolveModel(visualization)
      })
      .with('error', ({ error }) => {
        if (visualization.errors.length < MAX_REPORTED_ERRORS) visualization.errors.push(error)
      })
      .with('ended', ({ reason }) => {
        visualization.endReason = reason
        report(visualization)
      })
      .with('source-unavailable', ({ reason }) => {
        visualization.unavailableReason = reason
        report(visualization)
      })
      .with('unmounted', () => {
        report(visualization)
      })
      .exhaustive()
  })
  return () => {
    unsubscribe()
    tracked.clear()
  }
}
