import type { ScheduledTask } from '@shared/types/scheduled-task'
import { CalendarClock, CirclePlay, Pause, Pencil, Play, Trash2 } from 'lucide-react'
import type { ReactNode } from 'react'
import {
  useDeleteScheduledTask,
  useOpenScheduledTask,
  useRunScheduledTaskNow,
  useSetScheduledTaskEnabled,
  useShowScheduledTasks,
} from '@/features/scheduled-tasks'
import { Button } from '@/shared/ui/Button'
import { DENSE_MENU_ITEM_CLASS, MENU_SECTION_LABEL_CLASS } from '@/shared/ui/menu-styles'

function MenuItem({
  icon,
  children,
  danger = false,
  onSelect,
}: {
  readonly icon: ReactNode
  readonly children: ReactNode
  readonly danger?: boolean
  readonly onSelect: () => void
}) {
  return (
    <Button
      variant="unstyled"
      role="menuitem"
      className={danger ? `${DENSE_MENU_ITEM_CLASS} text-error-text` : DENSE_MENU_ITEM_CLASS}
      onClick={onSelect}
    >
      <span aria-hidden="true" className="grid size-4 shrink-0 place-items-center">
        {icon}
      </span>
      {children}
    </Button>
  )
}

/** The row's quick actions, inside the Summary so its outside-click dismissal leaves it alone. */
export function TaskMenuItems({
  task,
  close,
  onDelete,
}: {
  readonly task: ScheduledTask
  readonly close: () => void
  readonly onDelete: (task: ScheduledTask) => void
}) {
  const openTask = useOpenScheduledTask()
  const show = useShowScheduledTasks()
  const runNow = useRunScheduledTaskNow()
  const enabled = useSetScheduledTaskEnabled()
  const select = (action: () => void) => () => {
    close()
    action()
  }
  return (
    <>
      <div className={MENU_SECTION_LABEL_CLASS}>{task.name}</div>
      <MenuItem
        icon={<CalendarClock className="size-4" />}
        onSelect={select(() => openTask(task.id))}
      >
        Open
      </MenuItem>
      <MenuItem icon={<Play className="size-4" />} onSelect={select(() => runNow.mutate(task.id))}>
        Run now
      </MenuItem>
      <MenuItem
        icon={task.enabled ? <Pause className="size-4" /> : <CirclePlay className="size-4" />}
        onSelect={select(() => enabled.setEnabled(task.id, !task.enabled))}
      >
        {task.enabled ? 'Pause' : 'Resume'}
      </MenuItem>
      <MenuItem
        icon={<Pencil className="size-4" />}
        onSelect={select(() => show({ kind: 'edit', taskId: task.id }))}
      >
        Edit
      </MenuItem>
      <MenuItem danger icon={<Trash2 className="size-4" />} onSelect={select(() => onDelete(task))}>
        Delete…
      </MenuItem>
    </>
  )
}

/** A task's row and its delete question, which leave together at the Delete. */
export const TASK_ROW_SELECTOR = '[data-scheduled-summary-row]'
const SECTION_HEADING_SELECTOR = 'button[aria-controls^="session-summary-section-"]'

/**
 * Deleting the section's only task takes the whole section with it, so nothing inside is left to
 * hold focus: it moves to the next Summary section's heading, else the previous one's.
 */
function focusPastLastTask(from: Element) {
  const section = from.closest('section')
  if (section === null || section.querySelectorAll(TASK_ROW_SELECTOR).length > 1) return
  const headings = [
    ...(from.closest('aside')?.querySelectorAll<HTMLElement>(SECTION_HEADING_SELECTOR) ?? []),
  ]
  const own = headings.findIndex((heading) => section.contains(heading))
  const next = headings[own + 1] ?? headings[own - 1]
  next?.focus()
}

/**
 * The row's delete question. It starts on Cancel, so Enter never deletes, and Cancel hands focus
 * back to the row's menu button (docs/agents/design.md).
 */
export function DeleteConfirmation({
  task,
  onDone,
  onCancel,
}: {
  readonly task: ScheduledTask
  readonly onDone: () => void
  readonly onCancel: () => void
}) {
  const remove = useDeleteScheduledTask()
  return (
    <div
      role="alert"
      data-focus-kind="actions"
      className="flex items-center gap-2 px-2 py-1 text-xs text-text-secondary"
    >
      <span className="min-w-0 flex-1 truncate">Delete {task.name}?</span>
      <Button variant="ghost" size="xs" autoFocus onClick={onCancel}>
        Cancel
      </Button>
      <Button
        variant="danger"
        size="xs"
        onClick={(event) => {
          focusPastLastTask(event.currentTarget)
          remove(task.id)
          onDone()
        }}
      >
        Delete
      </Button>
    </div>
  )
}
