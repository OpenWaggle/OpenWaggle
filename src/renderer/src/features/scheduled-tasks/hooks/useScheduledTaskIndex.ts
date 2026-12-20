import { placeInScope } from '../lib/scheduled-tasks-view'
import { useScheduledTaskIndexStore } from '../state/scheduled-task-index-store'

/** Name of the Launch schedule that started this Session, if one did. */
export function useScheduledTaskLaunchedBy(sessionId: string) {
  return useScheduledTaskIndexStore((state) => state.launchedBy[sessionId] ?? null)
}

/** Whether any Scheduled task needs attention, for the dot on the Scheduled tasks row. */
export function useScheduledTasksNeedAttention() {
  return useScheduledTaskIndexStore((state) => state.attentionCount > 0)
}

/**
 * Whether a task the Right panel's Scheduled surface lists needs attention, for its rail marker,
 * by the rule the panel lists them with (`placeInScope`): a Heartbeat into this Session, wherever it
 * was created, so one a moved Chat kept counts; a task of the project; in a Chat, a Launch schedule
 * that starts a new chat. With neither a Chat nor a project the panel lists nothing.
 */
export function useScheduledTasksPanelNeedsAttention(scope: {
  readonly sessionId: string | null
  readonly projectPath: string | null
  readonly chat: boolean
}) {
  const projectPath = scope.chat ? null : scope.projectPath
  return useScheduledTaskIndexStore(
    (state) =>
      (scope.chat || projectPath !== null) &&
      state.attentionPlaces.some((place) =>
        placeInScope(place, { projectPath, sessionId: scope.sessionId }),
      ),
  )
}

/** Whether a Heartbeat runs in this Session or a Launch schedule started it. */
export function useSessionHasScheduledTasks(sessionId: string | null) {
  return useScheduledTaskIndexStore(
    (state) => sessionId !== null && state.scheduledSessionIds.includes(sessionId),
  )
}
