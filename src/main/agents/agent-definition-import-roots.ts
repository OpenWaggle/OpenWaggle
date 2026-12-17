import type { AgentDefinitionImportSource } from '@shared/types/agent-definition'
import { realPathAsStored } from '../adapters/filesystem/real-path-as-stored'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { isPathInsideDirectory } from '../utils/project-path-validation'

/**
 * The folders where other tools keep Agent definitions, from each tool's documentation:
 *
 * | Tool | User folder | Project folder |
 * | --- | --- | --- |
 * | Claude Code | `~/.claude/agents/**.md` | `.claude/agents/**.md` |
 * | Codex | `~/.codex/agents/*.toml` | `.codex/agents/*.toml` |
 * | Cursor | `~/.cursor/agents/*.md` | `.cursor/agents/*.md` |
 * | Gemini CLI | `~/.gemini/agents/*.md` | `.gemini/agents/*.md` |
 * | GitHub Copilot | `~/.copilot/agents/**.md` (CLI) | `.github/agents/**.md` |
 * | OpenCode | `~/.config/opencode/agents/**.md` (`agent/` before V2) | `.opencode/agents/**.md` (`agent/`) |
 *
 * Codex's `config.toml` is not read: its `[agents]` table holds Codex's own settings now.
 */
export interface ForeignAgentDefinitionRoot {
  readonly sourceTool: Exclude<AgentDefinitionImportSource, 'openwaggle'>
  readonly directory: string
  readonly extension: '.md' | '.toml'
}

const USER_FOLDERS: readonly (readonly [ForeignAgentDefinitionRoot['sourceTool'], string])[] = [
  ['claude-code', '.claude/agents'],
  ['codex', '.codex/agents'],
  ['cursor', '.cursor/agents'],
  ['gemini-cli', '.gemini/agents'],
  ['github-copilot', '.copilot/agents'],
  ['opencode', '.config/opencode/agents'],
  ['opencode', '.config/opencode/agent'],
]

const PROJECT_FOLDERS: readonly (readonly [ForeignAgentDefinitionRoot['sourceTool'], string])[] = [
  ['claude-code', '.claude/agents'],
  ['codex', '.codex/agents'],
  ['cursor', '.cursor/agents'],
  ['gemini-cli', '.gemini/agents'],
  ['github-copilot', '.github/agents'],
  ['opencode', '.opencode/agents'],
  ['opencode', '.opencode/agent'],
]

function rootsUnder(
  base: string,
  folders: readonly (readonly [ForeignAgentDefinitionRoot['sourceTool'], string])[],
) {
  return folders.map(
    ([sourceTool, folder]) =>
      ({
        sourceTool,
        directory: platformPath().join(base, ...folder.split('/')),
        extension: sourceTool === 'codex' ? '.toml' : '.md',
      }) satisfies ForeignAgentDefinitionRoot,
  )
}

/** The user's folders, then the project's when one is given. */
export function foreignAgentDefinitionRoots(input: {
  readonly userHome: string
  readonly projectPath?: string
}) {
  return [
    ...rootsUnder(input.userHome, USER_FOLDERS),
    ...(input.projectPath ? rootsUnder(input.projectPath, PROJECT_FOLDERS) : []),
  ]
}

async function canonicalDirectory(directory: string) {
  try {
    return await runPlatformEffect(realPathAsStored(directory))
  } catch {
    return undefined
  }
}

/**
 * Whether a canonical file path lies in one of those folders, so the first-run dialog may import
 * a file it found there without the person picking it in a file dialog.
 */
export async function isDiscoverableAgentDefinitionSource(input: {
  readonly sourcePath: string
  readonly userHome: string
  readonly projectPath?: string
}) {
  for (const root of foreignAgentDefinitionRoots(input)) {
    if (!input.sourcePath.toLowerCase().endsWith(root.extension)) continue
    const directory = await canonicalDirectory(root.directory)
    if (directory && isPathInsideDirectory(directory, input.sourcePath)) return true
  }
  return false
}
