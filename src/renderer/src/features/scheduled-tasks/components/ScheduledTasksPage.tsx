import type { ScheduledTask } from '@shared/types/scheduled-task'
import { useQuery } from '@tanstack/react-query'
import { CalendarClock, Plus } from 'lucide-react'
import { useState } from 'react'
import { SettingsSectionContainer } from '@/features/settings'
import { usePreferencesStore } from '@/features/settings/state'
import { scheduledTasksListQueryOptions } from '@/queries/scheduled-tasks'
import { useLeavingRowFocus } from '@/shared/hooks/useLeavingRowFocus'
import { Button } from '@/shared/ui/Button'
import { Select } from '@/shared/ui/Select'
import { scheduledTaskPlaces, shownScheduledTasksView } from '../lib/scheduled-tasks-view'
import { groupTasksByProject } from '../lib/task-groups'
import {
  useShownScheduledTaskPlaces,
  useShownScheduledTasks,
} from '../state/scheduled-task-changes'
import {
  type ScheduledTasksView,
  showScheduledTasksView,
  useScheduledTasksNavigationStore,
} from '../state/scheduled-tasks-navigation-store'
import { BackgroundStartSetting } from './BackgroundStartSetting'
import { ScheduledTaskRows } from './ScheduledTaskRows'
import { ScheduledTasksViewBody } from './ScheduledTasksViewBody'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'

const ALL_PROJECTS = ''
/** The filter for tasks with no project; never a project path, which is absolute. */
const CHATS = 'chats'

function filterValue(projectPath: string | null) {
  return projectPath ?? CHATS
}

/** What a New task opened from the filter starts with: a Chat's task, or one in a project. */
function newTaskDefaults(project: string, openProjectPath: string | null) {
  if (project === CHATS) return { kind: 'launch', chat: true } as const
  const projectPath = project === ALL_PROJECTS ? openProjectPath : project
  return projectPath ? { projectPath } : {}
}

const TASK_ROW_SELECTOR = '[data-qa="scheduled-task-row"]'

/** The open task's detail stands for its row in the list, which leaves with it on a delete. */
function detailRow(element: Element, container: HTMLElement) {
  if (element.closest('[data-scheduled-task-detail]') === null) return null
  return container.querySelector('[aria-current="true"]')?.closest(TASK_ROW_SELECTOR) ?? null
}

function show(view: ScheduledTasksView) {
  showScheduledTasksView('page', view)
}

function selectedTaskId(view: ScheduledTasksView) {
  return view.kind === 'task' || view.kind === 'edit' ? view.taskId : null
}

function Header({
  tasks,
  project,
  onProjectChange,
}: {
  readonly tasks: readonly ScheduledTask[]
  readonly project: string
  readonly onProjectChange: (project: string) => void
}) {
  const groups = groupTasksByProject(tasks)
  const openProjectPath = usePreferencesStore((state) => state.settings.projectPath)
  return (
    <div className="flex shrink-0 items-center gap-3 border-b border-border px-5 py-3">
      <div className="min-w-0 flex-1">
        <h2
          data-scheduled-tasks-heading
          tabIndex={-1}
          className="text-sm font-semibold text-text-primary"
        >
          Scheduled tasks
        </h2>
        <p className="text-xs text-text-tertiary">
          Prompts the Session Host sends on a schedule, in every project and chat. In a project
          Session, the Scheduled panel shows that project’s tasks; in a chat, its Heartbeats and the
          tasks that start a new chat.
        </p>
      </div>
      {groups.length > 1 ? (
        <Select
          aria-label="Project"
          value={project}
          onChange={(event) => onProjectChange(event.target.value)}
        >
          <option value={ALL_PROJECTS}>All projects</option>
          {groups.map((group) => (
            <option key={filterValue(group.projectPath)} value={filterValue(group.projectPath)}>
              {group.label}
            </option>
          ))}
        </Select>
      ) : null}
      <Button
        variant="primary"
        size="xs"
        leftIcon={<Plus className="size-3" />}
        onClick={() => show({ kind: 'new', defaults: newTaskDefaults(project, openProjectPath) })}
      >
        New task
      </Button>
    </div>
  )
}

function EmptyDetail({ hasTasks }: { readonly hasTasks: boolean }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
      <CalendarClock aria-hidden="true" className="size-6 text-text-tertiary" />
      <p className="max-w-sm text-xs text-text-tertiary">
        {hasTasks
          ? 'Choose a task to see its settings and history.'
          : 'No Scheduled tasks yet. A Heartbeat sends a prompt into one Session on a schedule; a Launch schedule starts a new Session each time it fires.'}
      </p>
    </div>
  )
}

/** The Scheduled tasks page: every task in every project, as a list and one task’s detail. */
export function ScheduledTasksPage() {
  const tasksQuery = useQuery(scheduledTasksListQueryOptions())
  const shownTasks = useShownScheduledTasks(tasksQuery.data)
  const storedView = useScheduledTasksNavigationStore((state) => state.page)
  const [project, setProject] = useState(ALL_PROJECTS)
  const tasks = shownTasks ?? []
  const places = useShownScheduledTaskPlaces(
    storedView,
    tasksQuery.data && scheduledTaskPlaces(tasksQuery.data),
  )
  const view = shownScheduledTasksView(storedView, places, null)
  const visible =
    project === ALL_PROJECTS
      ? tasks
      : tasks.filter((task) => filterValue(task.projectPath) === project)
  const groups = groupTasksByProject(visible).map((group) => ({
    id: filterValue(group.projectPath),
    label: group.label,
    ...(group.projectPath === null ? {} : { title: group.projectPath }),
    tasks: group.tasks,
  }))
  // A task deleted from its detail leaves the list at the click: focus goes to the next task.
  const focus = useLeavingRowFocus<HTMLDivElement>({
    rows: TASK_ROW_SELECTOR,
    rowOf: detailRow,
    fallback: (container) =>
      container?.parentElement?.querySelector<HTMLElement>('[data-scheduled-tasks-heading]') ??
      null,
  })

  return (
    <SettingsSectionContainer layout="fill">
      <Header tasks={tasks} project={project} onProjectChange={setProject} />
      <BackgroundStartSetting />
      <div className="flex min-h-0 flex-1" {...focus}>
        <div className="w-72 shrink-0 overflow-y-auto border-r border-border p-2">
          {tasksQuery.isError ? (
            <p role="alert" className="px-2 text-xs text-error-text">
              Scheduled tasks could not be loaded: {ipcErrorMessage(tasksQuery.error)}
            </p>
          ) : null}
          <ScheduledTaskRows
            groups={groups}
            selectedTaskId={selectedTaskId(view)}
            onSelect={(taskId) => show({ kind: 'task', taskId })}
          />
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          {view.kind === 'list' ? (
            <EmptyDetail hasTasks={tasks.length > 0} />
          ) : (
            <ScheduledTasksViewBody container="page" view={view} layout="wide" />
          )}
        </div>
      </div>
    </SettingsSectionContainer>
  )
}
