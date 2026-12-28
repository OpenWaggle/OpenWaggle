import type {
  LaunchScheduleWorkspace,
  ScheduledTask,
  ScheduledTaskInput,
  ScheduledTaskKind,
  ScheduledTaskNotificationPolicy,
  ScheduledTaskPatch,
  ScheduledTaskTarget,
} from '@shared/types/scheduled-task'
import { SCHEDULED_TASK_MAX_RUNS_LIMIT } from '@shared/types/scheduled-task'
import type { ThinkingLevel } from '@shared/types/settings'
import { addDays, isValidTimeZone, localDateOf, zonedEpoch } from '@shared/utils/zoned-time'
import {
  type HeartbeatDraftFields,
  heartbeatDraftFields,
  heartbeatSettingsFromDraft,
  NEW_HEARTBEAT_DRAFT_FIELDS,
} from './heartbeat-draft'
import {
  defaultScheduleDraft,
  draftFromSchedule,
  type ScheduleDraft,
  scheduleFromDraft,
} from './schedule-presets'
import { defaultNotificationPolicy } from './task-format'
import { namedGroups } from '@shared/utils/regex-named-groups'

/** Everything the Create/Edit editor holds, as the user typed it. */
export interface TaskEditorDraft extends HeartbeatDraftFields {
  readonly name: string
  readonly prompt: string
  readonly kind: ScheduledTaskKind
  readonly enabled: boolean
  /** Heartbeat target. */
  readonly sessionId: string
  /**
   * Made in a Chat, or a Launch schedule with no project: it runs into this chat or starts a new
   * chat each time, so it has no project or workspace to choose (ADR 0076).
   */
  readonly chat: boolean
  /** Launch schedule target. */
  readonly projectPath: string
  readonly workspace: LaunchScheduleWorkspace
  /** Empty means the project's default model, or a Heartbeat's Session model. */
  readonly modelId: string
  readonly thinkingLevel: ThinkingLevel | ''
  readonly agentDefinitionName: string
  readonly archiveFinishedSessions: boolean
  readonly schedule: ScheduleDraft
  readonly timeZone: string
  /** `YYYY-MM-DD`, or empty for no end date. */
  readonly endDate: string
  /** Text as typed, or empty for no run limit. */
  readonly maxRuns: string
  readonly notificationPolicy: ScheduledTaskNotificationPolicy
}

export type TaskDraftResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: string }

const DATE_PATTERN = /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/
const INTEGER_PATTERN = /^\d+$/
const DATE_PART_LENGTH = 2

export function newTaskDraft(input: {
  readonly kind: ScheduledTaskKind
  readonly timeZone: string
  readonly sessionId?: string
  readonly projectPath?: string
  readonly chat?: boolean
}) {
  const draft: TaskEditorDraft = {
    name: '',
    prompt: '',
    kind: input.kind,
    enabled: true,
    chat: input.chat ?? false,
    sessionId: input.sessionId ?? '',
    projectPath: input.projectPath ?? '',
    workspace: 'new-worktree',
    modelId: '',
    thinkingLevel: '',
    agentDefinitionName: '',
    archiveFinishedSessions: false,
    schedule: defaultScheduleDraft(input.kind),
    timeZone: input.timeZone,
    endDate: '',
    maxRuns: '',
    notificationPolicy: defaultNotificationPolicy(input.kind),
    ...NEW_HEARTBEAT_DRAFT_FIELDS,
  }
  return draft
}

/** Switching kind while creating also switches the defaults that depend on it. */
export function withDraftKind(draft: TaskEditorDraft, kind: ScheduledTaskKind) {
  if (draft.kind === kind) return draft
  const result: TaskEditorDraft = {
    ...draft,
    kind,
    schedule: defaultScheduleDraft(kind),
    notificationPolicy: defaultNotificationPolicy(kind),
  }
  return result
}

function pad(value: number) {
  return String(value).padStart(DATE_PART_LENGTH, '0')
}

/** The calendar day `endsAt` falls on in the task's own time zone. */
function endDateFromTimestamp(endsAt: number | null, timeZone: string) {
  if (endsAt === null) return ''
  const date = localDateOf(endsAt, timeZone)
  return `${String(date.year)}-${pad(date.month)}-${pad(date.day)}`
}

function launchDraftFields(target: ScheduledTaskTarget) {
  const model: Pick<TaskEditorDraft, 'modelId' | 'thinkingLevel'> = {
    modelId: target.modelId ?? '',
    thinkingLevel: target.thinkingLevel ?? '',
  }
  if (target.kind !== 'launch') return model
  return {
    ...model,
    ...(target.projectPath === null
      ? { chat: true }
      : { projectPath: target.projectPath, workspace: target.workspace }),
    agentDefinitionName: target.agentDefinitionName ?? '',
    archiveFinishedSessions: target.archiveFinishedSessions,
  }
}

export function draftFromTask(task: ScheduledTask) {
  const base = newTaskDraft({ kind: task.kind, timeZone: task.timeZone })
  return {
    ...base,
    ...launchDraftFields(task.target),
    name: task.name,
    prompt: task.prompt,
    enabled: task.enabled,
    sessionId: task.target.kind === 'heartbeat' ? task.target.sessionId : '',
    schedule: draftFromSchedule(task.schedule, task.kind),
    endDate: endDateFromTimestamp(task.endsAt, task.timeZone),
    maxRuns: task.maxRuns === null ? '' : String(task.maxRuns),
    notificationPolicy: task.notificationPolicy,
    ...heartbeatDraftFields(task),
  }
}

function modelChoiceFromDraft(draft: TaskEditorDraft) {
  return {
    ...(draft.modelId ? { modelId: draft.modelId } : {}),
    ...(draft.thinkingLevel ? { thinkingLevel: draft.thinkingLevel } : {}),
  }
}

function targetFromDraft(draft: TaskEditorDraft) {
  if (draft.kind === 'heartbeat') {
    if (draft.sessionId === '') {
      const result: TaskDraftResult<ScheduledTaskTarget> = {
        ok: false,
        error: 'Choose the Session to deliver into.',
      }
      return result
    }
    const result: TaskDraftResult<ScheduledTaskTarget> = {
      ok: true,
      value: { kind: 'heartbeat', sessionId: draft.sessionId, ...modelChoiceFromDraft(draft) },
    }
    return result
  }
  if (!draft.chat && draft.projectPath === '') {
    const result: TaskDraftResult<ScheduledTaskTarget> = { ok: false, error: 'Choose a project.' }
    return result
  }
  const agentDefinitionName = draft.agentDefinitionName.trim()
  const settings = {
    ...modelChoiceFromDraft(draft),
    ...(agentDefinitionName ? { agentDefinitionName } : {}),
    archiveFinishedSessions: draft.archiveFinishedSessions,
  }
  const result: TaskDraftResult<ScheduledTaskTarget> = {
    ok: true,
    // In a Chat, each run starts a new chat in a Chat folder of its own (ADR 0076).
    value: draft.chat
      ? { kind: 'launch', projectPath: null, ...settings }
      : {
          kind: 'launch',
          projectPath: draft.projectPath,
          workspace: draft.workspace,
          ...settings,
        },
  }
  return result
}

/** The last moment of the chosen day on the task's own time zone clock. */
export function endsAtFromDraft(endDate: string, timeZone: string) {
  if (endDate === '') {
    const result: TaskDraftResult<number | null> = { ok: true, value: null }
    return result
  }
  const match = DATE_PATTERN.exec(endDate)
  if (!match || !isValidTimeZone(timeZone)) {
    const result: TaskDraftResult<number | null> = { ok: false, error: 'Choose a valid end date.' }
    return result
  }
  const groups = namedGroups(match, ['year', 'month', 'day'])
  const day = {
    year: Number(groups?.year),
    month: Number(groups?.month),
    day: Number(groups?.day),
  }
  const nextMidnight = zonedEpoch(addDays(day, 1), 0, 0, timeZone)
  if (Number.isNaN(nextMidnight)) {
    const result: TaskDraftResult<number | null> = { ok: false, error: 'Choose a valid end date.' }
    return result
  }
  const result: TaskDraftResult<number | null> = { ok: true, value: nextMidnight - 1 }
  return result
}

function maxRunsFromDraft(maxRuns: string) {
  const trimmed = maxRuns.trim()
  if (trimmed === '') {
    const result: TaskDraftResult<number | null> = { ok: true, value: null }
    return result
  }
  const count = INTEGER_PATTERN.test(trimmed) ? Number(trimmed) : 0
  if (count < 1 || count > SCHEDULED_TASK_MAX_RUNS_LIMIT) {
    const result: TaskDraftResult<number | null> = {
      ok: false,
      error: 'Max runs must be a whole number of at least 1.',
    }
    return result
  }
  const result: TaskDraftResult<number | null> = { ok: true, value: count }
  return result
}

const NAME_WORD_LIMIT = 6
const NAME_LENGTH_LIMIT = 60

/** A task name from the start of its prompt, used until the user names the task. */
export function nameFromPrompt(prompt: string) {
  const firstLine = prompt.trim().split('\n')[0] ?? ''
  const words = firstLine
    .replace(/[.!?:;,]+$/u, '')
    .split(/\s+/u)
    .filter(Boolean)
  // A first line of only punctuation still names the task, rather than leaving no name.
  if (words.length === 0) return firstLine.slice(0, NAME_LENGTH_LIMIT)
  const name = words.slice(0, NAME_WORD_LIMIT).join(' ')
  const trimmed =
    name.length > NAME_LENGTH_LIMIT ? name.slice(0, NAME_LENGTH_LIMIT).trimEnd() : name
  return words.length > NAME_WORD_LIMIT || name.length > NAME_LENGTH_LIMIT ? `${trimmed}…` : trimmed
}

/** The create input an editor draft describes, or the first reason it does not yet. */
export function taskInputFromDraft(draft: TaskEditorDraft, original?: ScheduledTask | null) {
  if (draft.prompt.trim() === '') {
    const result: TaskDraftResult<ScheduledTaskInput> = {
      ok: false,
      error: 'Write the prompt to deliver.',
    }
    return result
  }
  const target = targetFromDraft(draft)
  if (!target.ok) return target
  const schedule = scheduleFromDraft(draft.schedule, draft.kind)
  if (!schedule.ok) {
    const result: TaskDraftResult<ScheduledTaskInput> = { ok: false, error: schedule.error }
    return result
  }
  const endsAt = endsAtFromDraft(draft.endDate, draft.timeZone)
  if (!endsAt.ok) return endsAt
  const maxRuns = maxRunsFromDraft(draft.maxRuns)
  if (!maxRuns.ok) return maxRuns
  const heartbeat =
    draft.kind === 'heartbeat'
      ? heartbeatSettingsFromDraft(
          draft,
          { endsAt: endsAt.value, maxRuns: maxRuns.value },
          original,
        )
      : null
  if (heartbeat && !heartbeat.ok) return heartbeat
  const result: TaskDraftResult<ScheduledTaskInput> = {
    ok: true,
    value: {
      name: draft.name.trim() || nameFromPrompt(draft.prompt),
      prompt: draft.prompt,
      enabled: draft.enabled,
      schedule: schedule.schedule,
      timeZone: draft.timeZone,
      endsAt: endsAt.value,
      maxRuns: maxRuns.value,
      target: target.value,
      notificationPolicy: draft.notificationPolicy,
      ...(heartbeat ? { heartbeat: heartbeat.value } : {}),
    },
  }
  return result
}

/**
 * The update patch for an edited task: a Heartbeat keeps its Session, and its Wake check is sent only
 * when changed. Never `enabled`: the editor cannot change it, and it undid a pause made meanwhile.
 */
export function taskPatchFromDraft(draft: TaskEditorDraft, original: ScheduledTask) {
  const input = taskInputFromDraft(draft, original)
  if (!input.ok) return input
  const { enabled: _enabled, ...value } = input.value
  return { ok: true, value } satisfies TaskDraftResult<ScheduledTaskPatch>
}
