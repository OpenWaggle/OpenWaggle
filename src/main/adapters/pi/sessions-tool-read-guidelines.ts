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

const STOPPING_ACTIONS = ['interrupt', 'interrupt_descendants', 'replace'] as const

/**
 * A Queen read `nodeCount: 0` for a Worker the person was working with and interrupted it as stuck
 * (#667). A Run stores its nodes when it settles, so the rule sends agents to its live activity
 * and to who started it. It is advice in `help` only: the Host refuses no stop for it.
 */
function interruptGuideline(permits: (action: string) => boolean) {
  const stops = STOPPING_ACTIONS.filter(permits)
  const last = stops.at(-1)
  if (last === undefined) return undefined
  const actions = stops.length === 1 ? last : `${stops.slice(0, -1).join(', ')} or ${last}`
  return [
    `Before ${actions} on a Run that looks stuck, read status or turns: nodeCount stays 0 until a Run settles, so judge an active Run by its activity (lastActivityAt, assistantMessages, toolCalls, runningTool; activeRunActivity in status) and by who started it (activeRunStartedBy).`,
    'A long tool call or a wait can send nothing for minutes. Do not stop a Run the user started (activeRunStartedBy.kind user) unless the user asks you to: they are working with that Session directly.',
  ].join(' ')
}
