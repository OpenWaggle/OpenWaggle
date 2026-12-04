import type { ScheduledTask } from '@shared/types/scheduled-task'
import type { ScheduledTasksView } from '../state/scheduled-tasks-navigation-store'

const LIST: ScheduledTasksView = { kind: 'list' }

/**
 * Where a task belongs, the one fact a container needs to tell whether it can show it: its
 * project, none for a Chat's tasks, and the Session a Heartbeat runs in.
 */
export interface ScheduledTaskPlace {
  readonly projectPath: string | null
  readonly sessionId: string | null
}

/** Task id → where it belongs. */
export type ScheduledTaskPlaces = Readonly<Record<string, ScheduledTaskPlace>>

export function scheduledTaskPlaces(tasks: readonly ScheduledTask[]) {
  return Object.fromEntries(
    tasks.map((task) => [
      task.id,
      {
        projectPath: task.projectPath,
        sessionId: task.target.kind === 'heartbeat' ? task.target.sessionId : null,
      },
    ]),
  ) satisfies ScheduledTaskPlaces
}

/**
 * Whether a container scoped to a Session and its project lists the task: a Heartbeat into that
 * Session wherever it was created, so one into a Chat moved to a project stays, and a task of
 * the same project. In a Chat that is a Launch schedule that starts a new chat, never a
 * Heartbeat into another Chat.
 */
export function placeInScope(
  place: ScheduledTaskPlace,
  scope: { readonly projectPath: string | null; readonly sessionId?: string | null },
) {
  if (place.sessionId !== null && place.sessionId === scope.sessionId) return true
  if (place.projectPath !== scope.projectPath) return false
  return scope.projectPath !== null || place.sessionId === null
}

/**
 * The view a container can actually show: a task that was deleted, or that the Right panel's
 * Session and project do not list, falls back to the list instead of an empty or foreign detail.
 * The panel body and its header title both resolve through here, so they never disagree.
 */
export function shownScheduledTasksView(
  view: ScheduledTasksView,
  places: ScheduledTaskPlaces | null | undefined,
  scope: { readonly projectPath: string | null; readonly sessionId?: string | null } | null,
) {
  if (view.kind === 'list' || !places) return view
  if (view.kind === 'new') {
    if (scope === null) return view
    const { defaults } = view
    if (defaults.sessionId !== undefined && defaults.sessionId !== scope.sessionId) return LIST
    if (defaults.projectPath !== undefined && defaults.projectPath !== scope.projectPath) {
      return LIST
    }
    return view
  }
  const place = places[view.taskId]
  if (!place) return LIST
  if (scope !== null && !placeInScope(place, scope)) return LIST
  return view
}
