import type { ScheduledTask } from '@shared/types/scheduled-task'
import { useQuery } from '@tanstack/react-query'
import { CalendarClock, Ellipsis, HeartPulse, Plus } from 'lucide-react'
import { type ReactNode, useRef, useState } from 'react'
import {
  describeSchedule,
  heartbeatSummaryText,
  heartbeatsForSession,
  lastCheckText,
  launchScheduleForSession,
  nextRunAbsoluteText,
  nextRunText,
  type ShownScheduledTask,
  useOpenScheduledTask,
  useShowScheduledTasks,
  useShownScheduledTasks,
} from '@/features/scheduled-tasks'
import { scheduledTasksListQueryOptions } from '@/queries/scheduled-tasks'
import { useLeavingRowFocus } from '@/shared/hooks/useLeavingRowFocus'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import { DeleteConfirmation, TaskMenuItems } from './ScheduledSummaryTaskMenu'
import { SessionSummarySection } from './SessionSummaryPrimitives'

const MENU_POPOVER_CLASS = 'w-56 overflow-hidden p-1.5'
/** A task's row and its delete question, which leave together at the Delete. */
const TASK_ROW_SELECTOR = '[data-scheduled-summary-row]'

function nextRunTooltip(task: ShownScheduledTask) {
  const check = lastCheckText(task, Date.now())
  if (check) return check
  const next = nextRunAbsoluteText(task)
  if (!task.enabled || next === null || task.waitingSince !== null) {
    return nextRunText(task, Date.now())
  }
  return `Next run: ${next}`
}

function TaskRow({
  task,
  label,
  value,
  icon,
  deleting,
  onDelete,
  onDeleteDone,
}: {
  readonly task: ShownScheduledTask
  readonly label: string
  readonly value: string
  readonly icon: ReactNode
  /** The row's delete confirmation shows under it, next to the task it names. */
  readonly deleting: boolean
  readonly onDelete: (task: ScheduledTask) => void
  readonly onDeleteDone: () => void
}) {
  const openTask = useOpenScheduledTask()
  const [menuOpen, setMenuOpen] = useState(false)
  const menuButton = useRef<HTMLButtonElement>(null)
  return (
    <div data-scheduled-summary-row className="space-y-1">
      <div className="group flex min-h-8 items-center rounded-md transition-colors hover:bg-bg-hover">
        <Button
          variant="unstyled"
          className="flex min-h-8 min-w-0 flex-1 items-center gap-2 px-2 text-left"
          aria-label={`Open ${task.name}`}
          title={nextRunTooltip(task)}
          onClick={() => openTask(task.id)}
          onContextMenu={(event) => {
            event.preventDefault()
            setMenuOpen(true)
          }}
        >
          <span aria-hidden="true" className="shrink-0 text-text-tertiary">
            {icon}
          </span>
          <span className="min-w-0 flex-1 truncate text-sm text-text-secondary">{label}</span>
          <span
            className={
              task.attention
                ? 'shrink-0 text-xs text-warning'
                : 'shrink-0 text-xs text-text-tertiary'
            }
          >
            {task.attention ? 'Needs attention' : value}
          </span>
        </Button>
        <Popover
          escapeClipping
          open={menuOpen}
          onOpenChange={setMenuOpen}
          placement="bottom-end"
          role="menu"
          className={MENU_POPOVER_CLASS}
          trigger={({ isOpen, toggle }) => (
            <Button
              ref={menuButton}
              variant="ghost"
              size="icon-sm"
              aria-label={`${task.name} actions`}
              data-focus-kind="actions"
              aria-haspopup="menu"
              aria-expanded={isOpen}
              className="mr-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100"
              onClick={toggle}
            >
              <Ellipsis className="size-3.5" />
            </Button>
          )}
        >
          <TaskMenuItems task={task} close={() => setMenuOpen(false)} onDelete={onDelete} />
        </Popover>
      </div>
      {deleting ? (
        <DeleteConfirmation
          task={task}
          onDone={onDeleteDone}
          onCancel={() => {
            onDeleteDone()
            menuButton.current?.focus()
          }}
        />
      ) : null}
    </div>
  )
}

/**
 * The Session Summary's Scheduled section (CONTEXT.md, Scheduled tasks): the Heartbeats that
 * run in this Session, or the Launch schedule that started it, as Codex's thread summary lists
 * them. A row opens the task where the user is; its menu holds the quick actions. In a Chat,
 * a new task runs into this chat or starts a new chat each time (ADR 0076).
 */
export function ScheduledSummarySection({
  sessionId,
  chat = false,
}: {
  readonly sessionId: string
  readonly chat?: boolean
}) {
  const { data: hostTasks } = useQuery(scheduledTasksListQueryOptions())
  const tasks = useShownScheduledTasks(hostTasks)
  if (!tasks) return null
  const heartbeats = heartbeatsForSession(tasks, sessionId)
  const launchedBy = launchScheduleForSession(tasks, sessionId)
  if (heartbeats.length === 0 && launchedBy === null) return null
  return (
    <ScheduledRows
      sessionId={sessionId}
      chat={chat}
      heartbeats={heartbeats}
      launchedBy={launchedBy}
    />
  )
}

function ScheduledRows({
  sessionId,
  chat,
  heartbeats,
  launchedBy,
}: {
  readonly sessionId: string
  readonly chat: boolean
  readonly heartbeats: readonly ScheduledTask[]
  readonly launchedBy: ScheduledTask | null
}) {
  const newTaskLabel = chat ? 'New Heartbeat for this chat' : 'New Heartbeat for this Session'
  const show = useShowScheduledTasks()
  const [expanded, setExpanded] = useState(true)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  // A deleted task leaves at its Delete: focus goes to the next task's actions button. The last
  // one takes the whole section with it (`ScheduledSummarySection`), so there is no heading left.
  const focus = useLeavingRowFocus<HTMLDivElement>({ rows: TASK_ROW_SELECTOR })

  return (
    <SessionSummarySection
      id="scheduled"
      title="Scheduled"
      count={heartbeats.length + (launchedBy ? 1 : 0)}
      expanded={expanded}
      onExpandedChange={setExpanded}
      actions={
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={newTaskLabel}
          title={newTaskLabel}
          onClick={() =>
            show({
              kind: 'new',
              defaults: { kind: 'heartbeat', sessionId, ...(chat ? { chat } : {}) },
            })
          }
        >
          <Plus className="size-3.5" />
        </Button>
      }
    >
      <div className="space-y-1" {...focus}>
        {heartbeats.map((task) => (
          <TaskRow
            key={task.id}
            task={task}
            label={task.name}
            value={heartbeatSummaryText(task) ?? describeSchedule(task.schedule)}
            icon={<HeartPulse className="size-4" />}
            deleting={deletingId === task.id}
            onDelete={(next) => setDeletingId(next.id)}
            onDeleteDone={() => setDeletingId(null)}
          />
        ))}
        {launchedBy ? (
          <TaskRow
            task={launchedBy}
            label={`Started by ${launchedBy.name}`}
            value={describeSchedule(launchedBy.schedule)}
            icon={<CalendarClock className="size-4" />}
            deleting={deletingId === launchedBy.id}
            onDelete={(next) => setDeletingId(next.id)}
            onDeleteDone={() => setDeletingId(null)}
          />
        ) : null}
      </div>
    </SessionSummarySection>
  )
}
