import type { ScheduledTask } from '@shared/types/scheduled-task'
import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { scheduledTaskDetailQueryOptions } from '@/queries/scheduled-tasks'
import { projectName } from '@/shared/lib/format'
import { Button } from '@/shared/ui/Button'
import { useLeavingRowFocus } from '@/shared/hooks/useLeavingRowFocus'
import { useNow } from '@/shared/hooks/useNow'
import { useOpenScheduledSession } from '../hooks/useOpenScheduledSession'
import {
  differingTimeZone,
  NOTIFICATION_POLICY_LABELS,
  SCHEDULED_TASK_KIND_LABELS,
  type ShownScheduledTask,
} from '../lib/task-format'
import { useShownScheduledTask } from '../state/scheduled-task-changes'
import type { ScheduledTaskEditorLayout } from './EditorTargetFields'
import { ScheduledTaskActions } from './ScheduledTaskActions'
import { ScheduledTaskHeartbeatNotices } from './ScheduledTaskHeartbeatNotices'
import { HeartbeatSettingRows } from './ScheduledTaskHeartbeatRows'
import {
  ScheduledTaskAttention,
  ScheduledTaskKindIcon,
  ScheduledTaskLastRunLine,
  ScheduledTaskScheduleLine,
} from './ScheduledTaskParts'
import { ScheduledTaskRunHistory } from './ScheduledTaskRunHistory'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'

function TargetLine({ task }: { readonly task: ScheduledTask }) {
  const openSession = useOpenScheduledSession()
  const { target } = task
  if (target.kind === 'heartbeat') {
    const model = [target.modelId, target.thinkingLevel ? `thinking ${target.thinkingLevel}` : null]
      .filter((part): part is string => Boolean(part))
      .join(' · ')
    // A Heartbeat into a Chat records no project; moving the Chat gives it one (ADR 0076).
    const into = task.projectPath === null ? 'its chat' : 'its Session'
    return (
      <span>
        Into{' '}
        <Button variant="link" size="none" onClick={() => openSession(target.sessionId)}>
          {into}
        </Button>{' '}
        when it is idle{model ? ` · its Runs use ${model}` : ''}
      </span>
    )
  }
  const details = [
    target.modelId,
    target.thinkingLevel ? `thinking ${target.thinkingLevel}` : null,
    target.agentDefinitionName ? `agent ${target.agentDefinitionName}` : null,
    target.archiveFinishedSessions ? 'archives finished runs' : null,
  ].filter((part): part is string => part !== null && part !== undefined)
  const where =
    target.projectPath === null
      ? 'A new chat, in a Chat folder of its own'
      : `A new Session in ${projectName(target.projectPath)}, in ${
          target.workspace === 'local' ? 'the local checkout' : 'a new worktree'
        }`
  return (
    <span>
      {where}
      {details.length > 0 ? ` · ${details.join(' · ')}` : ''}
    </span>
  )
}

function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <>
      <dt className="text-text-tertiary">{label}</dt>
      <dd className="min-w-0 text-text-secondary">{children}</dd>
    </>
  )
}

function TaskSettings({
  task,
  layout,
}: {
  readonly task: ShownScheduledTask
  readonly layout: ScheduledTaskEditorLayout
}) {
  const now = useNow()
  return (
    <dl
      className={
        layout === 'wide'
          ? 'grid grid-cols-[7rem_1fr] gap-x-4 gap-y-2 text-xs'
          : 'grid grid-cols-[5rem_1fr] gap-x-3 gap-y-2 text-xs'
      }
    >
      <Row label="Prompt">
        <p className="whitespace-pre-wrap text-text-primary">{task.prompt}</p>
      </Row>
      <Row label="Runs">
        <TargetLine task={task} />
      </Row>
      <Row label="When">
        <ScheduledTaskScheduleLine task={task} now={now} />
      </Row>
      <HeartbeatSettingRows task={task} />
      <Row label="Last run">
        <ScheduledTaskLastRunLine task={task} now={now} />
      </Row>
      <Row label="Notifies on">{NOTIFICATION_POLICY_LABELS[task.notificationPolicy]}</Row>
      <Row label="Created by">
        {task.creator.label} · {String(task.runCount)} runs
      </Row>
    </dl>
  )
}

/**
 * One task's settings, actions and run history. The Right panel and the Scheduled tasks page show the same view;
 * the container owns the way back.
 */
export function ScheduledTaskDetail({
  taskId,
  layout,
  onEdit,
  onDeleted,
}: {
  readonly taskId: string
  readonly layout: ScheduledTaskEditorLayout
  readonly onEdit: (task: ScheduledTask) => void
  readonly onDeleted: () => void
}) {
  const taskQuery = useQuery(scheduledTaskDetailQueryOptions(taskId))
  // Paused or resumed as clicked, and gone from the click on when deleted.
  const task = useShownScheduledTask(taskQuery.data)
  // An auto-paused task's Resume leaves with its notice at the click: focus goes to the switch
  // that now shows the task on.
  const focus = useLeavingRowFocus<HTMLDivElement>({
    fallback: (container) => container?.querySelector<HTMLElement>('[role="switch"]') ?? null,
  })
  if (taskQuery.isError) {
    return (
      <p role="alert" className="p-4 text-sm text-error-text">
        {ipcErrorMessage(taskQuery.error)}
      </p>
    )
  }
  if (!task) return null
  return (
    <div className="space-y-4 p-4" data-scheduled-task-detail {...focus}>
      <div className="flex items-start gap-2">
        <div className="pt-0.5">
          <ScheduledTaskKindIcon task={task} />
        </div>
        <div className="min-w-0 flex-1">
          {/* The Right panel header already names the task; the page shows only its own name. */}
          {layout === 'wide' ? (
            <h2 className="truncate text-sm font-semibold text-text-primary">{task.name}</h2>
          ) : null}
          <p className="text-xs text-text-tertiary">{SCHEDULED_TASK_KIND_LABELS[task.kind]}</p>
        </div>
        {layout === 'wide' ? (
          <ScheduledTaskActions task={task} onEdit={onEdit} onDeleted={onDeleted} />
        ) : null}
      </div>
      {layout === 'narrow' ? (
        <ScheduledTaskActions task={task} onEdit={onEdit} onDeleted={onDeleted} align="start" />
      ) : null}
      <ScheduledTaskAttention task={task} />
      <ScheduledTaskHeartbeatNotices task={task} />
      <TaskSettings task={task} layout={layout} />
      <ScheduledTaskRunHistory taskId={task.id} timeZone={differingTimeZone(task)} />
    </div>
  )
}
