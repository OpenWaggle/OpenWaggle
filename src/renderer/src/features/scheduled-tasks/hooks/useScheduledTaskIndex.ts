import { placeInScope } from '../lib/scheduled-tasks-view'
import { useScheduledTaskIndexStore } from '../state/scheduled-task-index-store'

/** Name of the Launch schedule that started this Session, if one did. */
export function useScheduledTaskLaunchedBy(sessionId: string) {
  return useScheduledTaskIndexStore((state) => state.launchedBy[sessionId] ?? null)
}

/** Whether any Scheduled task needs attention, for the Settings tab's dot. */
export function useScheduledTasksNeedAttention() {
  return useScheduledTaskIndexStore((state) => state.attentionCount > 0)
}

/**
 * Whether a task the Right panel's Scheduled surface lists needs attention, for its rail marker.
 * In a project, a task of that project. In a Chat, a task the Chat's panel lists by the same rule
 * (`placeInScope`): a Heartbeat into this Chat, or a Launch schedule that starts a new chat.
 */
export function useScheduledTasksPanelNeedsAttention(scope: {
  readonly sessionId: string | null
  readonly projectPath: string | null
  readonly chat: boolean
}) {
  return useScheduledTaskIndexStore((state) =>
    state.attentionPlaces.some((place) =>
      scope.chat
        ? placeInScope(place, { projectPath: null, sessionId: scope.sessionId })
        : scope.projectPath !== null && place.projectPath === scope.projectPath,
    ),
  )
}

/** Whether a Heartbeat runs in this Session or a Launch schedule started it. */
export function useSessionHasScheduledTasks(sessionId: string | null) {
  return useScheduledTaskIndexStore(
    (state) => sessionId !== null && state.scheduledSessionIds.includes(sessionId),
  )
}
