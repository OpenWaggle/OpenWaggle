import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import {
  type McpConfigFileId,
  type McpConfigLayer,
  type McpConfigScope,
  mcpConfigFileScope,
} from '../../../domain/mcp/config/mcp-config-merge'
import { platformPath, runPlatformEffect } from '../../../platform/platform-services'
import { realPathAsStored } from '../../filesystem/real-path-as-stored'
import { readFileText } from '../../platform-file-access'
import { danglingMcpFileLinkOf } from './mcp-file-links'
import { isMissingPath } from '../../../platform/platform-file-errors'

export interface McpConfigFileLocation {
  readonly fileId: McpConfigFileId
  readonly path: string
  readonly scope: McpConfigScope
}

export interface McpConfigFileRoots {
  /** The user's home directory; OpenWaggle's global file is `~/.openwaggle/mcp.json`. */
  readonly homeDir: string
  /** Pi's agent directory (`~/.pi/agent` unless `PI_CODING_AGENT_DIR` moves it). */
  readonly piAgentDir: string
  /** The durable project root, not a worktree working directory. Null outside a project. */
  readonly projectPath: string | null
}

const MCP_FILE_NAME = 'mcp.json'

function location(fileId: McpConfigFileId, filePath: string) {
  return {
    fileId,
    path: filePath,
    scope: mcpConfigFileScope(fileId),
  } satisfies McpConfigFileLocation
}

/**
 * The ADR 0051 file set in precedence order, lowest first. A file reached twice (a project that
 * is the home folder has `~/.openwaggle/mcp.json` as its project file) is read once, in its first
 * place.
 */
export async function mcpConfigFileLocations(roots: McpConfigFileRoots) {
  const files = allLocations(roots)
  // By real path: a project folder that links to `~/.openwaggle` reaches the global file too.
  const keys = await Promise.all(files.map((file) => realLocation(file.path)))
  const seen = new Set<string>()
  return files.filter((_file, index) => {
    const key = keys[index] ?? ''
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/**
 * Why a project has no OpenWaggle file of its own: it is the home folder, or its `.openwaggle`
 * folder links to `~/.openwaggle`. Either way its file is the global one.
 */
export const PROJECT_FILE_IS_GLOBAL =
  "This project's .openwaggle folder is the global one (the project is your home folder, or the folder links to ~/.openwaggle), so its mcp.json is the global file."

/**
 * Where a path really leads: the real path of its deepest part that exists (through links, in the
 * case the file system stores, `realPathAsStored`), with the rest of the path after it. Two
 * spellings of a folder that does not exist yet, below one that does, so agree.
 */
export const realLocationOf = Effect.fnUntraced(function* (filePath: string) {
  const path = yield* Path.Path
  const resolved = path.resolve(filePath)
  const missing: string[] = []
  for (let current = resolved; ; current = path.dirname(current)) {
    const real = yield* Effect.option(realPathAsStored(current))
    if (Option.isSome(real)) return path.join(real.value, ...missing.reverse())
    if (path.dirname(current) === current) return resolved
    missing.push(path.basename(current))
  }
})

/** `realLocationOf` from Promise code. */
export function realLocation(filePath: string) {
  return runPlatformEffect(realLocationOf(filePath))
}

function allLocations(roots: McpConfigFileRoots) {
  const path = platformPath()
  const global: McpConfigFileLocation[] = [
    location('pi-global', path.join(roots.piAgentDir, MCP_FILE_NAME)),
    location('openwaggle-global', path.join(roots.homeDir, '.openwaggle', MCP_FILE_NAME)),
  ]
  if (!roots.projectPath) return global
  return [
    ...global,
    location('project-mcp-json', path.join(roots.projectPath, '.mcp.json')),
    location('project-pi', path.join(roots.projectPath, '.pi', MCP_FILE_NAME)),
    location('project-openwaggle', path.join(roots.projectPath, '.openwaggle', MCP_FILE_NAME)),
  ] satisfies McpConfigFileLocation[]
}

/** OpenWaggle's file for a scope: where new servers and per-project switches are written. */
export function openWaggleMcpConfigPath(roots: McpConfigFileRoots, scope: McpConfigScope) {
  const path = platformPath()
  if (scope === 'global') return path.join(roots.homeDir, '.openwaggle', MCP_FILE_NAME)
  if (!roots.projectPath) throw new Error('A project is required for a project MCP file.')
  return path.join(roots.projectPath, '.openwaggle', MCP_FILE_NAME)
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

export interface McpConfigFileReader {
  /** Returns the file text, or undefined when it does not exist. */
  readonly readText: (filePath: string) => Promise<string | undefined>
}

export const nodeMcpConfigFileReader: McpConfigFileReader = {
  async readText(filePath) {
    try {
      return await readFileText(filePath)
    } catch (error) {
      if (!isMissingPath(error)) throw error
      // Not missing: read as missing, its overrides elsewhere would count as removable orphans.
      const dangling = await runPlatformEffect(danglingMcpFileLinkOf(filePath))
      if (dangling) throw new Error(dangling, { cause: error })
      return undefined
    }
  },
}

async function readLayer(file: McpConfigFileLocation, reader: McpConfigFileReader) {
  let text: string | undefined
  try {
    text = await reader.readText(file.path)
  } catch (error) {
    const layer: McpConfigLayer = {
      fileId: file.fileId,
      path: file.path,
      content: { kind: 'unreadable', error: errorMessage(error) },
    }
    return layer
  }
  if (text === undefined) {
    const layer: McpConfigLayer = {
      fileId: file.fileId,
      path: file.path,
      content: { kind: 'missing' },
    }
    return layer
  }
  // An empty file is an empty configuration, as an editor may leave it.
  if (!text.trim()) {
    const layer: McpConfigLayer = {
      fileId: file.fileId,
      path: file.path,
      content: { kind: 'parsed', value: {} },
    }
    return layer
  }
  try {
    const value: unknown = JSON.parse(text)
    const layer: McpConfigLayer = {
      fileId: file.fileId,
      path: file.path,
      content: { kind: 'parsed', value },
    }
    return layer
  } catch (error) {
    const layer: McpConfigLayer = {
      fileId: file.fileId,
      path: file.path,
      content: { kind: 'unreadable', error: errorMessage(error) },
    }
    return layer
  }
}

export async function readMcpConfigLayers(
  files: readonly McpConfigFileLocation[],
  reader: McpConfigFileReader = nodeMcpConfigFileReader,
) {
  const layers: McpConfigLayer[] = await Promise.all(files.map((file) => readLayer(file, reader)))
  return layers
}
