import type { ScheduledTask } from '@shared/types/scheduled-task'
import { useQuery } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { scheduledTasksListQueryOptions } from '@/queries/scheduled-tasks'
import { useLeavingRowFocus } from '@/shared/hooks/useLeavingRowFocus'
import { projectName } from '@/shared/lib/format'
import { Button } from '@/shared/ui/Button'
import { useOpenScheduledTasksPage } from '../hooks/useShowScheduledTasks'
import { scheduledTaskPlaces, shownScheduledTasksView } from '../lib/scheduled-tasks-view'
import {
  useShownScheduledTaskPlaces,
  useShownScheduledTasks,
} from '../state/scheduled-task-changes'
import {
  showScheduledTasksView,
  useScheduledTasksNavigationStore,
} from '../state/scheduled-tasks-navigation-store'
import { BackgroundStartOffer } from './BackgroundStartOffer'
import { type ScheduledTaskRowGroup, ScheduledTaskRows } from './ScheduledTaskRows'
import { ScheduledTasksViewBody } from './ScheduledTasksViewBody'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'

interface PanelScope {
  readonly sessionId: string | null
  readonly projectPath: string
}

/** A Heartbeat into this Session, wherever it was created: a Chat moved here keeps its own. */
function intoSession(task: ScheduledTask, sessionId: string | null) {
  return task.target.kind === 'heartbeat' && task.target.sessionId === sessionId
}

function panelGroups(tasks: readonly ScheduledTask[], scope: PanelScope) {
  const inProject = tasks.filter((task) => task.projectPath === scope.projectPath)
  const project = projectName(scope.projectPath)
  const groups: ScheduledTaskRowGroup[] = []
  if (scope.sessionId !== null) {
    groups.push({
      id: 'session',
      label: 'Into this Session',
      tasks: tasks.filter((task) => intoSession(task, scope.sessionId)),
      emptyText: 'No Heartbeat runs in this Session.',
    })
  }
  groups.push({
    id: 'launch',
    label: `Launch schedules in ${project}`,
    title: scope.projectPath,
    tasks: inProject.filter((task) => task.kind === 'launch'),
  })
  const otherHeartbeats = inProject.filter(
    (task) => task.kind === 'heartbeat' && !intoSession(task, scope.sessionId),
  )
  if (otherHeartbeats.length > 0) {
    groups.push({
      id: 'heartbeats',
      label: `Other Heartbeats in ${project}`,
      tasks: otherHeartbeats,
    })
  }
  return groups
}

/** In a Chat: its Heartbeats, and the Launch schedules that start a new chat (ADR 0076). */
function chatPanelGroups(tasks: readonly ScheduledTask[], sessionId: string | null) {
  return [
    {
      id: 'session',
      label: 'Into this chat',
      tasks: tasks.filter((task) => intoSession(task, sessionId)),
      emptyText: 'No Heartbeat runs in this chat.',
    },
    {
      id: 'new-chat',
      label: 'New chat each time',
      tasks: tasks.filter(
        (task) => task.target.kind === 'launch' && task.target.projectPath === null,
      ),
      emptyText: 'No task starts a new chat.',
    },
  ] satisfies ScheduledTaskRowGroup[]
}

function PanelList({
  sessionId,
  projectPath,
}: {
  readonly sessionId: string | null
  /** Null in a Chat. */
  readonly projectPath: string | null
}) {
  const tasksQuery = useQuery(scheduledTasksListQueryOptions())
  const tasks = useShownScheduledTasks(tasksQuery.data)
  const openPage = useOpenScheduledTasksPage()
  const chat = projectPath === null
  const create = () =>
    showScheduledTasksView('panel', {
      kind: 'new',
      defaults: sessionId
        ? { kind: 'heartbeat', sessionId, ...(chat ? { chat } : {}) }
        : { kind: 'launch', ...(projectPath === null ? { chat: true } : { projectPath }) },
    })
  const groups = tasks
    ? projectPath === null
      ? chatPanelGroups(tasks, sessionId)
      : panelGroups(tasks, { sessionId, projectPath })
    : null
  return (
    <div
      data-scheduled-tasks-list
      tabIndex={-1}
      className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3"
    >
      <div className="flex items-center justify-between gap-2 px-1">
        <p className="min-w-0 truncate text-xs text-text-tertiary" title={projectPath ?? undefined}>
          {projectPath === null ? 'Tasks in this chat' : `Tasks in ${projectName(projectPath)}`}
        </p>
        <Button
          variant="secondary"
          size="xs"
          leftIcon={<Plus className="size-3" />}
          onClick={create}
        >
          New task
        </Button>
      </div>
      <BackgroundStartOffer />
      {tasksQuery.isError ? (
        <p role="alert" className="px-2 text-xs text-error-text">
          Scheduled tasks could not be loaded: {ipcErrorMessage(tasksQuery.error)}
        </p>
      ) : null}
      {groups ? (
        <ScheduledTaskRows
          groups={groups}
          selectedTaskId={null}
          onSelect={(taskId) => showScheduledTasksView('panel', { kind: 'task', taskId })}
        />
      ) : null}
      <p className="px-2 pt-2 text-xs text-text-muted">
        {chat
          ? 'Tasks in projects and other chats are on the'
          : 'Tasks in other projects are on the'}{' '}
        <Button variant="link" size="none" onClick={() => openPage()}>
          Scheduled tasks page
        </Button>
      </p>
    </div>
  )
}

/**
 * The Right panel's Scheduled surface: the tasks of the project the user is in, Heartbeats into
 * this Session first. In a Chat, its Heartbeats and the Launch schedules that start a new chat.
 * Opening a task or New replaces the list in place (CONTEXT.md).
 */
export function ScheduledTasksPanel({
  sessionId,
  projectPath,
  chat = false,
}: {
  readonly sessionId: string | null
  readonly projectPath: string | null
  /** The open Session is a Chat, which has no project (ADR 0076). */
  readonly chat?: boolean
}) {
  const storedView = useScheduledTasksNavigationStore((state) => state.panel)
  const { data: tasks } = useQuery(scheduledTasksListQueryOptions())
  const places = useShownScheduledTaskPlaces(storedView, tasks && scheduledTaskPlaces(tasks))
  const view = shownScheduledTasksView(storedView, places, { projectPath, sessionId })
  // A task deleted from its detail goes back to the list, which has no row for it any more.
  const focus = useLeavingRowFocus<HTMLDivElement>({
    fallback: (container) =>
      container?.querySelector<HTMLElement>('[data-scheduled-tasks-list]') ?? null,
  })
  if (projectPath === null && !chat) {
    return <p className="p-4 text-xs text-text-tertiary">Open a project to see its tasks.</p>
  }
  return (
    <div className="contents" {...focus}>
      {view.kind === 'list' ? (
        <PanelList sessionId={sessionId} projectPath={projectPath} />
      ) : (
        <ScheduledTasksViewBody container="panel" view={view} layout="narrow" />
      )}
    </div>
  )
}
