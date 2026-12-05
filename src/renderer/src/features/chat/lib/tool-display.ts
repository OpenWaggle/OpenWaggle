import { match, P } from '@diegogbrisa/ts-match'
import type { JsonObject } from '@shared/types/json'
import type { UncheckedFields } from '@shared/types/unchecked-fields'
import { openWaggleToolLabel } from './tool-labels'
import type { SessionsToolTarget } from './tool-labels-sessions'

type PiNativeToolName = 'read' | 'write' | 'edit' | 'bash' | 'grep' | 'find' | 'ls'

interface ToolDisplayEntry {
  readonly primaryArg: string
  readonly verbs: {
    readonly running: string
    readonly completed: string
  }
}

/**
 * Display metadata for Pi-native tools that OpenWaggle renders as UI.
 * Runtime tool availability still comes from Pi, not from this map.
 */
const PI_TOOL_DISPLAY: Record<PiNativeToolName, ToolDisplayEntry> = {
  read: {
    primaryArg: 'path',
    verbs: { running: 'Reading', completed: 'Read' },
  },
  write: {
    primaryArg: 'path',
    verbs: { running: 'Writing', completed: 'Wrote' },
  },
  edit: {
    primaryArg: 'path',
    verbs: { running: 'Editing', completed: 'Edited' },
  },
  bash: {
    primaryArg: 'command',
    verbs: { running: 'Running', completed: 'Ran' },
  },
  grep: {
    primaryArg: 'pattern',
    verbs: { running: 'Searching', completed: 'Searched' },
  },
  find: {
    primaryArg: 'pattern',
    verbs: { running: 'Finding', completed: 'Found' },
  },
  ls: {
    primaryArg: 'path',
    verbs: { running: 'Listing', completed: 'Listed' },
  },
}

/** The arguments of Pi's native tools that their rows show. */
interface PiToolDisplayArgs {
  readonly path: string
  readonly glob: string
  readonly offset: number
  readonly limit: number
  readonly command: string
}

function displayArgs(args: JsonObject) {
  const fields: UncheckedFields<PiToolDisplayArgs> = args
  return fields
}

function searchRoot(args: JsonObject) {
  const { path } = displayArgs(args)
  return typeof path === 'string' && path ? path : '.'
}

function getDefaultEntry(name: string) {
  return {
    primaryArg: '',
    verbs: { running: name, completed: name },
  }
}

function isPiNativeToolName(name: string): name is PiNativeToolName {
  return Object.hasOwn(PI_TOOL_DISPLAY, name)
}

function getToolEntry(name: string) {
  if (isPiNativeToolName(name)) {
    return PI_TOOL_DISPLAY[name]
  }
  return getDefaultEntry(name)
}

function getToolActionText(name: string, args: JsonObject, isRunning: boolean) {
  const entry = getToolEntry(name)
  const verb = isRunning ? entry.verbs.running : entry.verbs.completed
  const label = formatToolTarget(name, args, entry.primaryArg)

  if (!label) return isRunning ? `${verb}...` : verb
  if (isRunning && name === 'bash') return `${verb} ${label}`
  return isRunning ? `${verb} ${label}...` : `${verb} ${label}`
}

function formatToolTarget(name: string, args: JsonObject, primaryArg: string) {
  return match({ name, args })
    .with(
      { name: 'bash', args: { command: P.select('command', P.string) } },
      ({ command }) => `\`${command}\``,
    )
    .with(
      { name: 'read', args: { path: P.select('path', P.string) } },
      ({ path }) => `${path}${formatReadLineSuffix(args)}`,
    )
    .with({ name: 'grep', args: { pattern: P.select('pattern', P.string) } }, ({ pattern }) => {
      const { glob } = displayArgs(args)
      const globSuffix = typeof glob === 'string' && glob ? ` (${glob})` : ''
      return `/${pattern}/ in ${searchRoot(args)}${globSuffix}`
    })
    .with({ name: 'find', args: { pattern: P.select('pattern', P.string) } }, ({ pattern }) => {
      return `${pattern} in ${searchRoot(args)}`
    })
    .with({ name: 'ls' }, () => searchRoot(args))
    .otherwise(() => {
      const value = args[primaryArg]
      return typeof value === 'string' ? value : ''
    })
}

function formatReadLineSuffix(args: JsonObject) {
  const fields = displayArgs(args)
  const offset = typeof fields.offset === 'number' ? fields.offset : undefined
  const limit = typeof fields.limit === 'number' ? fields.limit : undefined
  if (offset === undefined && limit === undefined) {
    return ''
  }

  const startLine = offset ?? 1
  if (limit === undefined) {
    return `:${String(startLine)}`
  }

  return `:${String(startLine)}-${String(startLine + limit - 1)}`
}

interface ActionTextParams {
  readonly name: string
  readonly args: JsonObject
  readonly awaitingResult: boolean
  readonly isRunning: boolean
  /** The Session a hive-tool call acts on, as the Hive knows it. */
  readonly sessionTarget?: SessionsToolTarget | null
  /** The `details` of the call's result, once it has one. */
  readonly resultDetails?: unknown
}

/**
 * A failed call keeps the text of the call it was: the row marks the failure with its icon, as
 * T3 Code's work log does.
 */
export function resolveActionText(params: ActionTextParams) {
  const label = isPiNativeToolName(params.name)
    ? null
    : openWaggleToolLabel(
        params.name,
        params.args,
        params.sessionTarget ?? null,
        params.resultDetails,
      )
  if (params.awaitingResult) {
    const result: string =
      label?.requested ?? formatStatusActionText('Requested', params.name, params.args)
    return result
  }
  if (label) {
    const result: string = params.isRunning ? label.running : label.done
    return result
  }
  return getToolActionText(params.name, params.args, params.isRunning)
}

function formatStatusActionText(prefix: string, name: string, args: JsonObject) {
  const { path, command } = displayArgs(args)
  if (typeof path === 'string') {
    return `${prefix} ${name} ${path}`
  }
  if (name === 'bash' && typeof command === 'string') {
    return `${prefix} ${name} \`${command}\``
  }
  return `${prefix} ${name}`
}
