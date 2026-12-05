import type { ScheduledTask } from '@shared/types/scheduled-task'
import { projectName } from '@/shared/lib/format'

export interface ScheduledTaskProjectGroup {
  readonly projectPath: string | null
  readonly label: string
  readonly tasks: readonly ScheduledTask[]
}

/** The group of tasks with no project: Heartbeats into Chats and Launches of a new chat. */
export const CHATS_GROUP_LABEL = 'Chats'

/** Tasks grouped by owning project, projects and tasks in name order, Chats' tasks last. */
export function groupTasksByProject(tasks: readonly ScheduledTask[]) {
  const byProject = new Map<string | null, ScheduledTask[]>()
  for (const task of tasks) {
    const group = byProject.get(task.projectPath)
    if (group) group.push(task)
    else byProject.set(task.projectPath, [task])
  }
  const result: readonly ScheduledTaskProjectGroup[] = [...byProject.entries()]
    .map(([projectPath, grouped]) => ({
      projectPath,
      label: projectPath === null ? CHATS_GROUP_LABEL : projectName(projectPath),
      tasks: grouped.sort((left, right) => left.name.localeCompare(right.name)),
    }))
    .sort(
      (left, right) =>
        Number(left.projectPath === null) - Number(right.projectPath === null) ||
        left.label.localeCompare(right.label),
    )
  return result
}

/** Heartbeats whose target is this Session. */
export function heartbeatsForSession(tasks: readonly ScheduledTask[], sessionId: string) {
  return tasks.filter(
    (task) => task.target.kind === 'heartbeat' && task.target.sessionId === sessionId,
  )
}

/** Session id → name of the Launch schedule that started it, newest run winning. */
export function launchedSessionNames(tasks: readonly ScheduledTask[]) {
  const names: Record<string, string> = {}
  for (const task of tasks) {
    if (task.kind !== 'launch') continue
    for (const sessionId of task.recentSessionIds) names[sessionId] ??= task.name
  }
  return names
}

/** The Launch schedule whose run started this Session, if one did. */
export function launchScheduleForSession(tasks: readonly ScheduledTask[], sessionId: string) {
  return (
    tasks.find((task) => task.kind === 'launch' && task.recentSessionIds.includes(sessionId)) ??
    null
  )
}
