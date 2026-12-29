import { matchBy } from '@openwaggle/ts-match'
import { getMessageText, type Message } from '@shared/types/agent'
import type {
  InlineVisualizationFrameEndReason,
  InlineVisualizationFrameError,
  InlineVisualizationOutcomeReport,
  InlineVisualizationUnavailableReason,
} from '@shared/types/inline-visualization'
import { api } from '@/shared/lib/ipc'
import { useChatStore } from './chat-store'
import { subscribeInlineVisualizationDiagnostics } from './inline-visualization-diagnostics'

/** The errors one visualization's report keeps; the first ones say what went wrong. */
const MAX_REPORTED_ERRORS = 32

interface TrackedVisualization {
  readonly sessionId: string
  readonly sourcePath: string
  ready: boolean
  readonly errors: InlineVisualizationFrameError[]
  endReason?: InlineVisualizationFrameEndReason
  unavailableReason?: InlineVisualizationUnavailableReason
  reported: boolean
}

function isReplyNaming(message: Message, quotedPath: string) {
  return message.role === 'assistant' && getMessageText(message).includes(quotedPath)
}

/**
 * The model of the reply that showed a visualization: the physical model of the newest assistant
 * message of the open Session whose text names the source's path. Undefined when that Session is
 * not the one open or no reply names it.
 */
function modelOfReply(sessionId: string, sourcePath: string) {
  const session = useChatStore.getState().activeSession
  if (session?.id !== sessionId) return undefined
  // The reference is JSON in the reply's text, so a path with backslashes is escaped there.
  const quotedPath = JSON.stringify(sourcePath).slice(1, -1)
  const reply = [...session.messages]
    .reverse()
    .find((message) => isReplyNaming(message, quotedPath))
  return reply?.model
}

function outcomeReport(tracked: TrackedVisualization, model: string | undefined) {
  return {
    sessionId: tracked.sessionId,
    sourcePath: tracked.sourcePath,
    ready: tracked.ready,
    errors: tracked.errors,
    ...(model === undefined ? {} : { model }),
    ...(tracked.endReason === undefined ? {} : { endReason: tracked.endReason }),
    ...(tracked.unavailableReason === undefined
      ? {}
      : { unavailableReason: tracked.unavailableReason }),
  } satisfies InlineVisualizationOutcomeReport
}

/**
 * Reports each shown visualization's outcome once, when its frame ends, its source turns out to be
 * unavailable, or it unmounts (ADR 0111). The report goes to the desktop's main process over
 * `visualizations:unregister-frame`, which already exists; main reduces it to a structured
 * `visualization.shown` summary under the Usage statistics setting, and drops the messages.
 * Returns the unsubscribe function.
 */
export function startInlineVisualizationOutcomeReporting() {
  const tracked = new Map<string, TrackedVisualization>()
  const report = (visualization: TrackedVisualization) => {
    if (visualization.reported) return
    visualization.reported = true
    const model = modelOfReply(visualization.sessionId, visualization.sourcePath)
    void api
      .unregisterInlineVisualizationFrame({ outcome: outcomeReport(visualization, model) })
      .catch(() => undefined)
  }
  const unsubscribe = subscribeInlineVisualizationDiagnostics((event) => {
    if (event.kind === 'mounted') {
      tracked.set(event.instanceId, {
        sessionId: event.sessionId,
        sourcePath: event.sourcePath,
        ready: false,
        errors: [],
        reported: false,
      })
      return
    }
    const visualization = tracked.get(event.instanceId)
    if (event.kind === 'unmounted') tracked.delete(event.instanceId)
    if (!visualization || visualization.reported) return
    matchBy(event, 'kind')
      .with('ready', () => {
        visualization.ready = true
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
