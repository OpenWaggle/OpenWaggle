/**
 * Outside content (#622 decision 15, ADR 0088): which tool calls bring text from outside the
 * user's computer into a Run. A note mutation in a Run that has read outside content waits for the
 * user's approval, because a web page could otherwise plant a note that loads into every later
 * Session. Pure: the per-Run record lives in the application layer and asks this module.
 *
 * Unknown tools count as outside, so a new MCP server or extension tool costs an extra approval,
 * never a planted note. The shell rule catches the common cases only: a script that downloads a
 * page slips past it, and the user documentation says so.
 */
import { HIVE_TOOL_NAME } from '@shared/constants/hive'
import { OPENWAGGLE_DOCS_TOOL_NAME } from '@shared/constants/openwaggle-docs'
import { SAVE_NOTE_TOOL_NAME } from '@shared/constants/memory'
import { VISUALIZE_PREVIEW_TOOL_NAME } from '@shared/constants/visualize-preview'
import { isMcpServerReachToolName, parseMcpToolName } from '@shared/utils/mcp-tool-names'
import { commandReachesNetwork } from './network-commands'

/** Why a Run counts as having read outside content. */
export type OutsideContentKind =
  | 'web-search'
  | 'web-page'
  | 'browser-preview'
  | 'visualization-check'
  | 'mcp'
  | 'source-control'
  | 'network-command'
  | 'session-transcript'
  | 'worker-result'
  | 'memory-provider'
  | 'unknown-tool'

export interface OutsideContent {
  readonly kind: OutsideContentKind
  /**
   * The tool that brought it in; absent for a Worker result delivered to the Run, for the message
   * of a Change request watch's wake and for notes an extension's Memory provider supplied.
   */
  readonly toolName?: string
}

/** One tool call as the Run saw it start. */
export interface ObservedToolCall {
  readonly toolName: string
  readonly args: unknown
  /** The Session the Run belongs to, so reading its own transcript is not outside. */
  readonly ownSessionId: string
}

/**
 * Tools that only touch the user's own files and OpenWaggle's own content. The codemode call is
 * local because each of its child calls is recorded on its own. `search_notes` arrives with slice 3
 * of #622; the note tools read and write the user's own notes.
 */
const LOCAL_TOOL_NAMES: ReadonlySet<string> = new Set([
  'read',
  'ls',
  'grep',
  'find',
  'edit',
  'write',
  'tool_search',
  OPENWAGGLE_DOCS_TOOL_NAME,
  'visualize',
  'codemode',
  SAVE_NOTE_TOOL_NAME,
  'search_notes',
  // Project actions run commands the user configured for the project.
  'project_actions',
  // Waggle and the goal tools (the pi-goal-x extension) return model text, not outside content.
  'waggle_invoke',
  'create_goal',
  'get_goal',
  'update_goal',
  'set_goal_tasks',
  'update_goal_task',
  'goal_question',
  'goal_questionnaire',
  'propose_goal_draft',
])

/**
 * A codemode script's `models.*` calls (classify, generate images, list models) show as nested
 * calls but are not tools: they work on text the script already holds.
 */
const CODEMODE_MODEL_CALL_PREFIX = 'models.'

/** The tools of OpenWaggle's web search fork, `@openwaggle/web-access`, by their default names. */
const WEB_TOOL_KINDS: ReadonlyMap<string, OutsideContentKind> = new Map([
  ['web_search', 'web-search'],
  ['fetch_content', 'web-page'],
  ['get_search_content', 'web-page'],
  ['source_check', 'web-page'],
])

const BROWSER_PREVIEW_TOOL_PREFIX = 'preview_'
const SOURCE_CONTROL_TOOL_NAME = 'source_control'
/** The agent's pull request tools (#702): a request's text is written by other people. */
const PULL_REQUEST_TOOL_PREFIX = 'pull_request_'
const SHELL_TOOL_NAMES: ReadonlySet<string> = new Set(['bash', 'powershell'])

/**
 * `hive` actions that return another Session's conversation or a Worker's result. Listing and
 * checking status do not count (decision 15 amendment); `search` counts by its result, see
 * `classifyToolResult`.
 */
const HIVE_TRANSCRIPT_ACTIONS: ReadonlySet<string> = new Set(['read', 'turns', 'items', 'export'])
/** Actions that return content without naming a Session the Run could own. */
const HIVE_CONTENT_ACTIONS: ReadonlyMap<string, OutsideContentKind> = new Map([
  ['exports_read', 'session-transcript'],
  ['delegations_read', 'worker-result'],
])

function stringField(args: unknown, field: string) {
  if (typeof args !== 'object' || args === null || !(field in args)) return undefined
  const value: unknown = Reflect.get(args, field)
  return typeof value === 'string' ? value : undefined
}

function hiveCallContent(call: ObservedToolCall) {
  const action = stringField(call.args, 'action')
  if (action === undefined) return null
  const contentKind = HIVE_CONTENT_ACTIONS.get(action)
  if (contentKind) return contentKind
  if (!HIVE_TRANSCRIPT_ACTIONS.has(action)) return null
  return stringField(call.args, 'sessionId') === call.ownSessionId ? null : 'session-transcript'
}

function shellCallContent(call: ObservedToolCall) {
  const command = stringField(call.args, 'command')
  // A shell call whose command cannot be read is not one OpenWaggle recognises.
  if (command === undefined) return 'unknown-tool'
  return commandReachesNetwork(command) ? 'network-command' : null
}

function namedToolContent(toolName: string) {
  const web = WEB_TOOL_KINDS.get(toolName)
  if (web) return web
  if (toolName === VISUALIZE_PREVIEW_TOOL_NAME) return 'visualization-check'
  if (toolName.startsWith(BROWSER_PREVIEW_TOOL_PREFIX)) return 'browser-preview'
  if (toolName === SOURCE_CONTROL_TOOL_NAME || toolName.startsWith(PULL_REQUEST_TOOL_PREFIX)) {
    return 'source-control'
  }
  if (parseMcpToolName(toolName) || isMcpServerReachToolName(toolName)) return 'mcp'
  return 'unknown-tool'
}

function outsideKind(call: ObservedToolCall) {
  const { toolName } = call
  if (LOCAL_TOOL_NAMES.has(toolName) || toolName.startsWith(CODEMODE_MODEL_CALL_PREFIX)) {
    return null
  }
  if (toolName === HIVE_TOOL_NAME) return hiveCallContent(call)
  if (SHELL_TOOL_NAMES.has(toolName)) return shellCallContent(call)
  return namedToolContent(toolName)
}

/** What outside content a tool call brings into the Run, judged by its arguments; null for a local call. */
export function classifyToolCall(call: ObservedToolCall) {
  const kind = outsideKind(call)
  if (kind === null) return null
  const content: OutsideContent = { kind, toolName: call.toolName }
  return content
}

/** One finished tool call, for the calls whose result decides whether it read outside content. */
export interface ObservedToolResult extends ObservedToolCall {
  readonly result: unknown
}

/** How deep a result is searched for a transcript match; a hive result nests a few levels. */
const RESULT_SEARCH_DEPTH = 8
const HIVE_SEARCH_ACTION = 'search'

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null
}

function field(value: object, name: string) {
  const entry: unknown = Reflect.get(value, name)
  return entry
}

/** A Session summary whose search evidence quotes another Session's transcript. */
function quotesAnotherTranscript(value: object, ownSessionId: string) {
  const evidence = field(value, 'discoveryEvidence')
  if (!isObject(evidence) || !isObject(field(evidence, 'transcriptMatch'))) return false
  const snippet = field(evidence, 'snippet')
  return (
    typeof snippet === 'string' &&
    snippet.trim() !== '' &&
    field(value, 'sessionId') !== ownSessionId
  )
}

/** A text part of a result that holds the JSON the model read, parsed; undefined for prose. */
function parsedJson(text: string) {
  const start = text.trimStart()[0]
  if (start !== '{' && start !== '[') return undefined
  try {
    const parsed: unknown = JSON.parse(text)
    return parsed
  } catch {
    return undefined
  }
}

/**
 * Whether a `hive search` result carries a snippet of another Session's transcript. The result
 * reaches the record as the tool returned it (its structured details and the JSON text the model
 * read), or as codemode passed it on, so every object and JSON text in it is searched.
 */
function searchReturnedTranscript(result: unknown, ownSessionId: string) {
  const pending: { readonly value: unknown; readonly depth: number }[] = [
    { value: result, depth: 0 },
  ]
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { depth } = next
    const value = typeof next.value === 'string' ? parsedJson(next.value) : next.value
    if (!isObject(value) || depth > RESULT_SEARCH_DEPTH) continue
    if (quotesAnotherTranscript(value, ownSessionId)) return true
    for (const entry of Object.values(value)) pending.push({ value: entry, depth: depth + 1 })
  }
  return false
}

/**
 * What outside content a finished tool call brought into the Run, judged by its result. Only
 * `hive search` is judged this way: a full-transcript search that matched another Session's
 * messages returns snippets of them, while no matches or title-only matches stay local.
 */
export function classifyToolResult(call: ObservedToolResult) {
  if (call.toolName !== HIVE_TOOL_NAME) return null
  if (stringField(call.args, 'action') !== HIVE_SEARCH_ACTION) return null
  if (!searchReturnedTranscript(call.result, call.ownSessionId)) return null
  const content: OutsideContent = { kind: 'session-transcript', toolName: call.toolName }
  return content
}

const OUTSIDE_CONTENT_PHRASES: Readonly<Record<OutsideContentKind, string>> = {
  'web-search': 'searched the web',
  'web-page': 'read a web page',
  'browser-preview': 'used the Browser preview',
  'visualization-check': 'checked a visualization',
  mcp: 'used a connected service',
  'source-control': 'read from source control',
  'network-command': 'ran a command that reads from the internet',
  'session-transcript': "read another Session's conversation",
  'worker-result': 'received a result or report from another Session',
  'memory-provider': "read notes from an extension's Memory provider",
  'unknown-tool': 'used a tool OpenWaggle does not know',
}

/** Why a note mutation waits for the user's approval. */
export type NoteApprovalReason =
  | { readonly kind: 'outside-content'; readonly content: OutsideContent }
  | { readonly kind: 'ask-every-save' }

/**
 * Why a note mutation needs the user's approval, or null when it goes through. Outside content
 * names its cause even when the user also asked to approve every save: it says more.
 */
export function noteApprovalReason(input: {
  readonly outside: OutsideContent | null
  readonly askEverySave: boolean
}) {
  if (input.outside) {
    const reason: NoteApprovalReason = { kind: 'outside-content', content: input.outside }
    return reason
  }
  if (!input.askEverySave) return null
  const reason: NoteApprovalReason = { kind: 'ask-every-save' }
  return reason
}

/** The line the approval card shows under the note. */
export function noteApprovalReasonText(reason: NoteApprovalReason) {
  if (reason.kind === 'ask-every-save') return 'You asked to approve every save.'
  const phrase = OUTSIDE_CONTENT_PHRASES[reason.content.kind]
  const tool =
    reason.content.kind === 'unknown-tool' && reason.content.toolName
      ? ` (${reason.content.toolName})`
      : ''
  return `This turn ${phrase}${tool}, so a save needs your OK.`
}
