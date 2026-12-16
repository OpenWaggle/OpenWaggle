import { HIVE_TOOL_NAME } from '@shared/constants/hive'
import type { AgentDefinitionImportSource } from '@shared/types/agent-definition'

/**
 * Pi's built-in tools and OpenWaggle's native `hive` tool: present in every project, so a
 * translation may name them even when the project's tool catalog did not load.
 */
export const BUILTIN_AND_NATIVE_TOOL_NAMES = [
  'read',
  'bash',
  'powershell',
  'edit',
  'write',
  'grep',
  'find',
  'ls',
  HIVE_TOOL_NAME,
] as const

/** The web-access extension's tools; named only when the catalog lists them. */
const WEB_SEARCH = 'web_search'
const WEB_FETCH = 'fetch_content'
export const WEB_ACCESS_TOOL_NAMES = [WEB_SEARCH, WEB_FETCH] as const
const SHELL = ['bash', 'powershell'] as const

/** What a Cursor `readonly` or a Claude Code `plan` Agent keeps: reading and searching. */
export const READ_ONLY_TOOL_NAMES = ['read', 'grep', 'find', 'ls'] as const

/**
 * A foreign tool name's OpenWaggle tools, or `harness` for a tool of the source's own harness
 * (a todo list, plan mode, a background shell's output) whose loss changes no access.
 */
export type ImportedToolTranslation = readonly string[] | 'harness'

type ToolTable = Readonly<Partial<Record<string, ImportedToolTranslation>>>

/** Claude Code's tools (code.claude.com/docs/en/sub-agents, "Available tools"). */
const CLAUDE_CODE: ToolTable = {
  read: ['read'],
  notebookread: ['read'],
  edit: ['edit'],
  multiedit: ['edit'],
  write: ['write'],
  bash: ['bash'],
  powershell: ['powershell'],
  grep: ['grep'],
  glob: ['find'],
  ls: ['ls'],
  websearch: [WEB_SEARCH],
  webfetch: [WEB_FETCH],
  task: [HIVE_TOOL_NAME],
  agent: [HIVE_TOOL_NAME],
  todowrite: 'harness',
  exitplanmode: 'harness',
  bashoutput: 'harness',
  killshell: 'harness',
  killbash: 'harness',
}

/** Gemini CLI's tools (google-gemini/gemini-cli docs/reference/tools.md). */
const GEMINI_CLI: ToolTable = {
  read_file: ['read'],
  read_many_files: ['read'],
  list_directory: ['ls'],
  glob: ['find'],
  grep_search: ['grep'],
  search_file_content: ['grep'],
  replace: ['edit'],
  write_file: ['write'],
  run_shell_command: SHELL,
  google_web_search: [WEB_SEARCH],
  web_fetch: [WEB_FETCH],
  write_todos: 'harness',
  complete_task: 'harness',
  ask_user: 'harness',
  update_topic: 'harness',
  enter_plan_mode: 'harness',
  exit_plan_mode: 'harness',
  tracker_create_task: 'harness',
  tracker_update_task: 'harness',
  tracker_get_task: 'harness',
  tracker_list_tasks: 'harness',
  tracker_add_dependency: 'harness',
  tracker_visualize: 'harness',
}

/** GitHub Copilot's case-insensitive tool aliases (docs.github.com, custom agents configuration). */
const GITHUB_COPILOT: ToolTable = {
  execute: SHELL,
  shell: SHELL,
  bash: ['bash'],
  powershell: ['powershell'],
  read: ['read', 'ls'],
  notebookread: ['read'],
  edit: ['edit', 'write'],
  multiedit: ['edit', 'write'],
  write: ['edit', 'write'],
  notebookedit: ['edit', 'write'],
  search: ['grep', 'find'],
  grep: ['grep'],
  glob: ['find'],
  agent: [HIVE_TOOL_NAME],
  'custom-agent': [HIVE_TOOL_NAME],
  task: [HIVE_TOOL_NAME],
  web: [WEB_SEARCH, WEB_FETCH],
  websearch: [WEB_SEARCH],
  webfetch: [WEB_FETCH],
  todo: 'harness',
  todowrite: 'harness',
}

/** OpenCode's tool names and permission actions (opencode.ai/docs/agents, "Permissions"). */
const OPENCODE: ToolTable = {
  bash: SHELL,
  shell: SHELL,
  edit: ['edit', 'write'],
  write: ['write'],
  patch: ['edit'],
  read: ['read'],
  glob: ['find'],
  grep: ['grep'],
  list: ['ls'],
  webfetch: [WEB_FETCH],
  websearch: [WEB_SEARCH],
  task: [HIVE_TOOL_NAME],
  subagent: [HIVE_TOOL_NAME],
  todowrite: 'harness',
  todoread: 'harness',
}

const TABLES: Readonly<Record<AgentDefinitionImportSource, ToolTable>> = {
  'claude-code': CLAUDE_CODE,
  'gemini-cli': GEMINI_CLI,
  'github-copilot': GITHUB_COPILOT,
  opencode: OPENCODE,
  cursor: {},
  codex: {},
  openwaggle: {},
}

/** The wildcard every tool that has a tools list uses for "all tools". */
export function isAllToolsEntry(name: string) {
  return name.trim() === '*'
}

export function translateImportedToolName(sourceTool: AgentDefinitionImportSource, name: string) {
  const translation = TABLES[sourceTool][name.trim().toLowerCase()]
  return translation
}
