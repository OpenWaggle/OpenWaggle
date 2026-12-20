import { interruptGuideline } from './sessions-tool-interrupt-guideline'

/** Whether the Session's grant permits a hive action. */
type Permits = (action: string) => boolean

/** What `read` and `status` report, for an agent whose grant permits either. */
export function readStatusGuidelines(permits: Permits) {
  return [
    // #351: `queueState: "running"` with `activeRunId: null` read as a stuck Session.
    permits('status')
      ? 'status queueState running means the Follow-up queue is not paused, not that a Run is active; activeRunId null means the Session is idle.'
      : undefined,
    // #443: before, an agent could see a Session's model only on assistant items.
    permits('read') || permits('status')
      ? "read and status report the Session's current model and thinkingLevel; list and search do not."
      : undefined,
    interruptGuideline(permits),
  ]
}
