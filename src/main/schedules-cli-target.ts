import { platformPath } from './platform/platform-services'
import type { ScheduledTaskTarget } from '@shared/types/scheduled-task'
import { THINKING_LEVELS } from '@shared/types/settings'
import { CommandCliUsageError } from './command-cli-option-contract'
import { hasFlag, option, type ParsedArguments } from './mcp-cli-arguments'
import { required, sessionArgument } from './schedules-cli-arguments'

/** The target of `openwaggle schedules create`: a Heartbeat's Session or a Launch's project. */

function thinkingLevel(value: string | undefined) {
  if (value === undefined) return undefined
  const level = THINKING_LEVELS.find((candidate) => candidate === value)
  if (!level) {
    throw new CommandCliUsageError(`--thinking must be one of ${THINKING_LEVELS.join(', ')}.`)
  }
  return level
}

function workspace(value: string | undefined) {
  if (value === undefined || value === 'new-worktree') return 'new-worktree' as const
  if (value === 'local') return 'local' as const
  throw new CommandCliUsageError('--workspace must be new-worktree or local.')
}

/** A task's own model and thinking level, for its Runs only. */
function modelChoice(arguments_: ParsedArguments) {
  const model = option(arguments_, 'model')
  const thinking = thinkingLevel(option(arguments_, 'thinking'))
  return {
    ...(model ? { modelId: model } : {}),
    ...(thinking ? { thinkingLevel: thinking } : {}),
  }
}

const LAUNCH_ONLY_OPTIONS = ['workspace', 'agent', 'archive-finished'] as const

function heartbeatTarget(sessionId: string, arguments_: ParsedArguments) {
  const launchOnly = LAUNCH_ONLY_OPTIONS.filter((name) => option(arguments_, name) !== undefined)
  if (launchOnly.length > 0) {
    throw new CommandCliUsageError(
      `${launchOnly.map((name) => `--${name}`).join(', ')} apply only to a Launch schedule.`,
    )
  }
  const target: ScheduledTaskTarget = { kind: 'heartbeat', sessionId, ...modelChoice(arguments_) }
  return target
}

function launchSettings(arguments_: ParsedArguments) {
  const agent = option(arguments_, 'agent')
  return {
    ...modelChoice(arguments_),
    ...(agent ? { agentDefinitionName: agent } : {}),
    archiveFinishedSessions: hasFlag(arguments_, 'archive-finished'),
  }
}

function launchTarget(projectPath: string, arguments_: ParsedArguments) {
  return {
    kind: 'launch',
    projectPath: platformPath().resolve(projectPath),
    workspace: workspace(option(arguments_, 'workspace')),
    ...launchSettings(arguments_),
  } satisfies ScheduledTaskTarget
}

/** `--new-chat`: a Launch schedule with no project starts a new Chat each run (ADR 0076). */
function newChatTarget(arguments_: ParsedArguments) {
  if (option(arguments_, 'workspace') !== undefined) {
    throw new CommandCliUsageError(
      'A new chat each run works in a Chat folder of its own, so it has no --workspace.',
    )
  }
  return {
    kind: 'launch',
    projectPath: null,
    ...launchSettings(arguments_),
  } satisfies ScheduledTaskTarget
}

/** The target a create names, and the words after it that may be its prompt. */
export function createTarget(arguments_: ParsedArguments) {
  const [kind, targetArgument, ...words] = arguments_.positionals
  const newChat = hasFlag(arguments_, 'new-chat')
  if (kind === 'heartbeat') {
    if (newChat) throw new CommandCliUsageError('--new-chat applies only to a Launch schedule.')
    const sessionId = sessionArgument(targetArgument, 'the Heartbeat Session')
    return { kind, target: heartbeatTarget(sessionId, arguments_), words }
  }
  if (kind !== 'launch') {
    throw new CommandCliUsageError(
      'create needs heartbeat <session>, launch <project-path>, or launch --new-chat.',
    )
  }
  if (newChat) {
    return {
      kind,
      target: newChatTarget(arguments_),
      words: targetArgument === undefined ? words : [targetArgument, ...words],
    }
  }
  const projectPath = required(targetArgument, 'the Launch schedule project path')
  return { kind, target: launchTarget(projectPath, arguments_), words }
}
