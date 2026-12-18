import type { ScheduledTask } from '@shared/types/scheduled-task'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate, useRouter } from '@tanstack/react-router'
import { useSessionProjectPath } from '@/features/sessions/hooks'
import { scheduledTasksListQueryOptions } from '@/queries/scheduled-tasks'
import { hasRightPanelController, showRightPanelSurface } from '@/shared/lib/right-panel-surfaces'
import { placeInScope } from '../lib/scheduled-tasks-view'
import {
  type ScheduledTasksView,
  showScheduledTasksView,
} from '../state/scheduled-tasks-navigation-store'
import { useOpenChatSessionId } from './useOpenChatSessionId'

/** The Scheduled tasks page, a Sidebar page (ADR 0090). */
const SCHEDULED_TASKS_PAGE = { to: '/pages/$page', params: { page: 'scheduled' } } as const

function isChatPath(pathname: string) {
  return pathname === '/' || pathname.startsWith('/sessions/')
}

/**
 * Whether a Chat's Scheduled surface shows `view`: its list, a new task with no project, a
 * Heartbeat into the Chat, or a task that starts a new chat each time (ADR 0076).
 */
function chatPanelShows(
  view: ScheduledTasksView,
  tasks: readonly ScheduledTask[] | undefined,
  chatSessionId: string,
) {
  if (view.kind === 'list') return true
  if (view.kind === 'new') {
    const { projectPath, sessionId } = view.defaults
    return projectPath === undefined && (sessionId === undefined || sessionId === chatSessionId)
  }
  const task = tasks?.find((candidate) => candidate.id === view.taskId)
  if (!task) return false
  const place = {
    projectPath: task.projectPath,
    sessionId: task.target.kind === 'heartbeat' ? task.target.sessionId : null,
  }
  return placeInScope(place, { projectPath: null, sessionId: chatSessionId })
}

/**
 * Opens a Scheduled tasks view where the user is: the Right panel's Scheduled surface when a
 * chat for the task's project is open, or the Chat the task belongs to, otherwise the Scheduled
 * tasks page (CONTEXT.md).
 */
export function useShowScheduledTasks() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const router = useRouter()
  const sessionProjectPath = useSessionProjectPath()
  const chatSessionId = useOpenChatSessionId()

  const knownTasks = () =>
    queryClient.getQueryData<readonly ScheduledTask[]>(scheduledTasksListQueryOptions().queryKey)

  /** The task's project; undefined when the list does not know the task yet. */
  const taskProject = (taskId: string) =>
    knownTasks()?.find((task) => task.id === taskId)?.projectPath

  /** Whether the open Session's Scheduled surface lists what `view` shows. */
  const panelShows = (view: ScheduledTasksView) => {
    if (chatSessionId !== null) return chatPanelShows(view, knownTasks(), chatSessionId)
    const projectPath =
      view.kind === 'task' || view.kind === 'edit'
        ? taskProject(view.taskId)
        : view.kind === 'new'
          ? (view.defaults.projectPath ?? sessionProjectPath)
          : sessionProjectPath
    // A task the list does not know yet opens on the page, which lists every task; the panel
    // would only fall back to its own project's list.
    return sessionProjectPath !== null && projectPath === sessionProjectPath
  }

  return (view: ScheduledTasksView) => {
    const inPanel =
      isChatPath(router.state.location.pathname) && hasRightPanelController() && panelShows(view)
    if (inPanel) {
      showScheduledTasksView('panel', view)
      showRightPanelSurface('scheduled-tasks')
      return
    }
    showScheduledTasksView('page', view)
    void navigate(SCHEDULED_TASKS_PAGE)
  }
}

/** Opens the Scheduled tasks page, every project, on `view`. */
export function useOpenScheduledTasksPage() {
  const navigate = useNavigate()
  return (view: ScheduledTasksView = { kind: 'list' }) => {
    showScheduledTasksView('page', view)
    void navigate(SCHEDULED_TASKS_PAGE)
  }
}

/** Opens one task's detail and history where the user is. */
export function useOpenScheduledTask() {
  const show = useShowScheduledTasks()
  return (taskId: string) => show({ kind: 'task', taskId })
}
