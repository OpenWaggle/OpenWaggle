import type { ScheduledTask } from '@shared/types/scheduled-task'
import {
  createPendingChanges,
  createSendOrder,
  type PendingChanges,
} from '@/shared/lib/pending-changes'
import type { ScheduledTaskPlaces } from '../lib/scheduled-tasks-view'
import type { ShownScheduledTask } from '../lib/task-format'
import type { ScheduledTasksView } from './scheduled-tasks-navigation-store'

/** One order for both kinds: a delete that overtook a pause made the pause fail on no task. */
const sendInOrder = createSendOrder()

/** Pause and resume the Host has not answered, by task id. */
export const scheduledTaskEnabledChanges = createPendingChanges<boolean>(sendInOrder)

/** Deletes the Host has not answered, by task id. */
export const scheduledTaskDeletions = createPendingChanges<true>(sendInOrder)

function withEnabled(task: ScheduledTask, enabled: boolean | undefined) {
  let shown: ShownScheduledTask = task
  // The Host presents a paused task with no next run and no wait, so a pause shows the same.
  if (enabled === false && task.enabled) {
    shown = { ...task, enabled, nextRunAt: null, nextNominalAt: null, waitingSince: null }
  }
  if (enabled === true && !task.enabled) shown = { ...task, enabled, resuming: true }
  return shown
}

function showChanges(
  tasks: readonly ScheduledTask[],
  enabled: PendingChanges<boolean>,
  deleted: PendingChanges<true>,
) {
  const unchanged: readonly ShownScheduledTask[] = tasks
  if (enabled.size === 0 && deleted.size === 0) return unchanged
  return tasks
    .filter((task) => !deleted.has(task.id))
    .map((task) => withEnabled(task, enabled.get(task.id)?.value))
}

/** The Host's task list with the person's pending pauses, resumes and deletes over it. */
export function useShownScheduledTasks(tasks: readonly ScheduledTask[] | undefined) {
  const enabled = scheduledTaskEnabledChanges.usePendingChanges()
  const deleted = scheduledTaskDeletions.usePendingChanges()
  return tasks && showChanges(tasks, enabled, deleted)
}

/** One task as the Host read it, paused or resumed as clicked; undefined while it is deleted. */
export function useShownScheduledTask(task: ScheduledTask | undefined) {
  const enabled = scheduledTaskEnabledChanges.usePendingValue(task?.id ?? '')
  const deleted = scheduledTaskDeletions.usePendingValue(task?.id ?? '')
  if (!task || deleted) return undefined
  return withEnabled(task, enabled)
}

/**
 * The places a container resolves its view against. A task being deleted has none, so its detail
 * gives way to the list at the click; its open editor stays until the Host deleted it, since
 * leaving it throws the draft away.
 */
export function useShownScheduledTaskPlaces(
  view: ScheduledTasksView,
  places: ScheduledTaskPlaces | null | undefined,
) {
  const deleted = scheduledTaskDeletions.usePendingChanges()
  if (!places || deleted.size === 0 || view.kind === 'edit') return places
  return Object.fromEntries(Object.entries(places).filter(([taskId]) => !deleted.has(taskId)))
}
