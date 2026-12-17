import type { LaunchScheduleTarget, ScheduledTaskTarget } from '@shared/types/scheduled-task'
import { sessionsToolThinkingLevel } from './sessions-tool-thinking'
import { platformPath } from '../../platform/platform-services'

/** The flat fields of a Launch schedule's target, as the Hive tool and openwaggle_hive accept them. */
export interface LaunchCommandFields {
  readonly projectPath?: string
  readonly workspace?: string
  readonly model?: string
  readonly thinking?: string
  readonly agent?: string
  readonly archiveFinishedSessions?: boolean
}

/** Where a Launch schedule that names no project launches, from the calling Session. */
export interface LaunchCommandDefaults {
  /** The calling Session's project, which a Launch schedule targets by default. */
  readonly launchProjectPath?: string
  /**
   * The calling Session is a Chat working in this folder: a Launch schedule naming no project
   * starts a new Chat each run, and the folder is never a project to launch in (ADR 0076).
   */
  readonly chatFolder?: string
}

export const CHAT_FOLDER_PROJECT_REFUSAL =
  "projectPath names this Chat's own folder, which is no project. Leave projectPath out to start a new chat each run, or name a project's absolute path to launch there."

export const NEW_CHAT_WORKSPACE_REFUSAL =
  'A new chat each run works in a Chat folder of its own, so it has no workspace. Leave workspace out, or name projectPath to start each run in that project.'

function launchWorkspace(value: string | undefined) {
  if (value === undefined) return undefined
  if (value === 'new-worktree' || value === 'local') return value
  throw new Error('A Launch schedule workspace is new-worktree or local.')
}

/** The optional Launch settings: given fields win, then the current target's. */
function launchSettings(fields: LaunchCommandFields, base: LaunchScheduleTarget | undefined) {
  const thinkingLevel = sessionsToolThinkingLevel(fields.thinking) ?? base?.thinkingLevel
  const modelId = fields.model ?? base?.modelId
  const agentDefinitionName = fields.agent ?? base?.agentDefinitionName
  return {
    ...(modelId ? { modelId } : {}),
    ...(thinkingLevel ? { thinkingLevel } : {}),
    ...(agentDefinitionName ? { agentDefinitionName } : {}),
    archiveFinishedSessions:
      fields.archiveFinishedSessions ?? base?.archiveFinishedSessions ?? false,
  }
}

/** A Launch schedule with no project: each run starts a new Chat (ADR 0076). */
function newChatLaunchTarget(fields: LaunchCommandFields, base: LaunchScheduleTarget | undefined) {
  if (fields.workspace !== undefined) throw new Error(NEW_CHAT_WORKSPACE_REFUSAL)
  return {
    kind: 'launch',
    projectPath: null,
    ...launchSettings(fields, base),
  } satisfies ScheduledTaskTarget
}

/** The current target's workspace; a task that started a new chat had none. */
function projectWorkspace(base: LaunchScheduleTarget | undefined) {
  return base && base.projectPath !== null ? base.workspace : undefined
}

function namesChatFolder(fields: LaunchCommandFields, defaults: LaunchCommandDefaults) {
  return (
    defaults.chatFolder !== undefined &&
    fields.projectPath !== undefined &&
    platformPath().resolve(fields.projectPath) === platformPath().resolve(defaults.chatFolder)
  )
}

/**
 * The Launch target the fields set, merged into the current target on an update. A Chat's
 * schedule that names no project, or a task that already starts a new chat, starts a new Chat.
 */
export function launchTarget(
  fields: LaunchCommandFields,
  base: LaunchScheduleTarget | undefined,
  defaults: LaunchCommandDefaults,
) {
  if (namesChatFolder(fields, defaults)) throw new Error(CHAT_FOLDER_PROJECT_REFUSAL)
  const projectPath = fields.projectPath ?? (base ? base.projectPath : defaults.launchProjectPath)
  if (projectPath === null || (projectPath === undefined && defaults.chatFolder !== undefined)) {
    return newChatLaunchTarget(fields, base)
  }
  if (!projectPath) throw new Error('A Launch schedule requires projectPath.')
  return {
    kind: 'launch',
    projectPath,
    workspace: launchWorkspace(fields.workspace) ?? projectWorkspace(base) ?? 'new-worktree',
    ...launchSettings(fields, base),
  } satisfies ScheduledTaskTarget
}
