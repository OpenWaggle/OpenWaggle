import { HIVE_TOOL_NAME } from '@shared/constants/hive'
import { SAVE_NOTE_TOOL_NAME, SEARCH_NOTES_TOOL_NAME } from '@shared/constants/memory'
import { isMcpServerReachToolName, parseMcpToolName } from '@shared/utils/mcp-tool-names'
import { CODEMODE_TOOL_NAME } from './codemode-tool-view'

/**
 * What kind of tool a transcript row shows, so the row can carry an icon of that kind. The tool
 * name is Pi's; MCP tools are named `mcp__<namespace>__<tool>` as Pi names them.
 */
export type ToolKind =
  | 'workers'
  | 'mcp'
  | 'script'
  | 'shell'
  | 'read'
  | 'edit'
  | 'write'
  | 'grep'
  | 'find'
  | 'ls'
  | 'browser'
  | 'actions'
  | 'scm'
  | 'goals'
  | 'waggle'
  | 'web'
  | 'memory'
  | 'other'

const BROWSER_PREVIEW_TOOL_PREFIX = 'preview_'
/** The agent's pull request tools (issue #702): `pull_request_read`, `pull_request_merge`… */
const PULL_REQUEST_TOOL_PREFIX = 'pull_request_'

/**
 * The Hive tool was named `sessions` before ADR 0053. A transcript that recorded a call under that
 * name keeps it, and the call shows as an unrecognized tool (`other`), not a Worker row.
 */
const TOOL_KINDS_BY_NAME: ReadonlyMap<string, ToolKind> = new Map<string, ToolKind>([
  [HIVE_TOOL_NAME, 'workers'],
  [CODEMODE_TOOL_NAME, 'script'],
  ['bash', 'shell'],
  ['powershell', 'shell'],
  ['read', 'read'],
  ['edit', 'edit'],
  ['write', 'write'],
  ['grep', 'grep'],
  ['find', 'find'],
  ['ls', 'ls'],
  ['project_actions', 'actions'],
  ['source_control', 'scm'],
  ['openwaggle_docs', 'read'],
  // The goal tools of the pi-goal-x extension.
  ['create_goal', 'goals'],
  ['get_goal', 'goals'],
  ['update_goal', 'goals'],
  ['set_goal_tasks', 'goals'],
  ['update_goal_task', 'goals'],
  ['goal_question', 'goals'],
  ['goal_questionnaire', 'goals'],
  ['propose_goal_draft', 'goals'],
  ['waggle_invoke', 'waggle'],
  ['waggle_agree', 'waggle'],
  // The tools of OpenWaggle's web search fork, `@openwaggle/web-access`.
  ['web_search', 'web'],
  ['fetch_content', 'web'],
  ['get_search_content', 'web'],
  ['source_check', 'web'],
  // Memory's note tools (#622).
  [SAVE_NOTE_TOOL_NAME, 'memory'],
  [SEARCH_NOTES_TOOL_NAME, 'memory'],
])

/** A script's `models.*` calls are not tools and fall to `other`. */
export function toolKind(name: string) {
  const known = TOOL_KINDS_BY_NAME.get(name)
  if (known) return known
  if (isMcpServerReachToolName(name) || parseMcpToolName(name)) return 'mcp' as const
  if (name.startsWith(BROWSER_PREVIEW_TOOL_PREFIX)) return 'browser' as const
  if (name.startsWith(PULL_REQUEST_TOOL_PREFIX)) return 'scm' as const
  return 'other' as const
}
