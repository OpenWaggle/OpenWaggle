import { isJsonRecord } from '../../../domain/mcp/config/mcp-server-config'
import {
  type McpConfigFileReader,
  type McpConfigFileRoots,
  nodeMcpConfigFileReader,
} from './mcp-config-files'
import { clearMcpServerOverrideEnabled, updateMcpServerSettings } from './mcp-config-writer'
import { loadMcpMergedConfig } from './mcp-runtime-config'
import { writtenMcpServers } from '../mcp-config-server-maps'
import { platformPath } from '../../../platform/platform-services'

/** The files as they would read without `name`'s entry in `filePath`. */
function readerWithoutEntry(reader: McpConfigFileReader, filePath: string, name: string) {
  const path = platformPath()
  const target = path.resolve(filePath)
  return {
    async readText(candidate) {
      const text = await reader.readText(candidate)
      if (text === undefined || path.resolve(candidate) !== target) return text
      try {
        const parsed: unknown = JSON.parse(text)
        const written = writtenMcpServers(parsed)
        if (!isJsonRecord(parsed) || !isJsonRecord(written)) return text
        const { [name]: _removed, ...servers } = written
        return JSON.stringify({ ...parsed, mcpServers: servers })
      } catch {
        return text
      }
    },
  } satisfies McpConfigFileReader
}

/**
 * Whether `name` is on as the files below `filePath`'s entry for it leave it: the value a switch in
 * that entry overrides. Undefined when no other file defines the server.
 */
export async function inheritedMcpServerEnabled(
  roots: McpConfigFileRoots,
  filePath: string,
  name: string,
  reader: McpConfigFileReader = nodeMcpConfigFileReader,
) {
  const merged = await loadMcpMergedConfig(roots, readerWithoutEntry(reader, filePath, name))
  const server = merged.servers.find((candidate) => candidate.name === name)
  return server ? server.config.enabled !== false : undefined
}

/**
 * Saves a switch in an override-only entry. One back to what the files below give is taken out
 * instead of written as `enabled: true`: kept, it would stop a later change below, such as turning
 * the server off for every project, from reaching this one.
 */
export async function writeMcpServerSwitch(
  roots: McpConfigFileRoots,
  reader: McpConfigFileReader,
  filePath: string,
  name: string,
  enabled: boolean,
) {
  if ((await inheritedMcpServerEnabled(roots, filePath, name, reader)) === enabled) {
    clearMcpServerOverrideEnabled(filePath, name)
    return
  }
  updateMcpServerSettings(filePath, name, { enabled }, { override: true })
}
