import type { McpWriteDestination } from '@shared/types/mcp-configuration'
import { Effect } from 'effect'
import {
  isOpenWaggleMcpConfigFile,
  type McpConfigFileId,
  mcpConfigFileScope,
} from '../../../domain/mcp/config/mcp-config-merge'
import { validateMcpServerEntry } from '../../../domain/mcp/config/mcp-server-entry-validation'
import {
  type McpAddServerInput,
  McpConfigurationError,
  type McpConfigurationScopeInput,
  type McpConfigurationServiceShape,
  type McpRemoveServerInput,
  type McpSetServerEnabledInput,
  type McpSetServerExposureInput,
} from '../../../ports/mcp-configuration-service'
import {
  type McpConfigFileReader,
  type McpConfigFileRoots,
  mcpConfigFileLocations,
  nodeMcpConfigFileReader,
  PROJECT_FILE_IS_GLOBAL,
} from './mcp-config-files'
import {
  assertDestinationInScope,
  assertNameFree,
  assertNoProjectAuth,
  assertPiReadableDestination,
  assertProjectDestination,
} from './mcp-config-write-guards'
import {
  addMcpServerEntry,
  removeMcpServerEntry,
  updateMcpServerSettings,
} from './mcp-config-writer'
import { buildMcpConfigurationView } from './mcp-configuration-view'
import { removeEmptyOpenWaggleProjectFile } from './mcp-empty-project-file'
import { writeMcpServerSwitch } from './mcp-inherited-settings'
import { removeOrphanedOverride, removeOrphanedOverrides } from './mcp-orphaned-overrides'
import { loadMcpMergedConfig } from './mcp-runtime-config'

export interface FilesystemMcpConfigurationOptions {
  readonly homeDir: string
  readonly piAgentDir: string
  readonly reader?: McpConfigFileReader
  /**
   * The projects whose `.openwaggle/mcp.json` may override a global server; removing one removes
   * its override-only entries there too.
   */
  readonly knownProjectPaths?: () => Promise<readonly string[]>
}

function describe(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

interface ServiceContext {
  readonly roots: (input: McpConfigurationScopeInput) => McpConfigFileRoots
  readonly reader: McpConfigFileReader
}

async function fileFor(
  context: ServiceContext,
  input: McpConfigurationScopeInput,
  fileId: McpConfigFileId,
) {
  const file = (await mcpConfigFileLocations(context.roots(input))).find(
    (location) => location.fileId === fileId,
  )
  if (!file) {
    throw new McpConfigurationError({
      reason: 'validation',
      message: context.roots(input).projectPath
        ? `${PROJECT_FILE_IS_GLOBAL} Change the server for every project instead.`
        : 'A project is required for a project MCP file.',
    })
  }
  return file.path
}

async function findServer(
  context: ServiceContext,
  input: McpConfigurationScopeInput,
  name: string,
) {
  const server = (await loadMcpMergedConfig(context.roots(input), context.reader)).servers.find(
    (candidate) => candidate.name === name,
  )
  if (!server) {
    throw new McpConfigurationError({
      reason: 'not-found',
      message: `No MCP server named "${name}" is configured.`,
    })
  }
  return server
}

async function setEnabled(context: ServiceContext, input: McpSetServerEnabledInput) {
  const server = await findServer(context, input, input.name)
  if (input.target === 'project' && input.destination) assertProjectDestination(input.destination)
  if (input.target === 'project' && server.scope === 'global') {
    const projectOverride =
      server.override && mcpConfigFileScope(server.override.fileId) === 'project'
        ? server.override.path
        : undefined
    const filePath = input.destination
      ? await fileFor(context, input, input.destination)
      : (projectOverride ?? (await fileFor(context, input, 'project-openwaggle')))
    await writeMcpServerSwitch(
      context.roots(input),
      context.reader,
      filePath,
      input.name,
      input.enabled,
    )
    return filePath
  }
  if (server.override) {
    const roots = context.roots(input)
    await writeMcpServerSwitch(
      roots,
      context.reader,
      server.override.path,
      input.name,
      input.enabled,
    )
    return server.override.path
  }
  updateMcpServerSettings(server.source.path, input.name, { enabled: input.enabled })
  return server.source.path
}

async function setExposure(context: ServiceContext, input: McpSetServerExposureInput) {
  const server = await findServer(context, input, input.name)
  const filePath = server.override?.path ?? server.source.path
  updateMcpServerSettings(
    filePath,
    input.name,
    {
      ...(input.exposure ? { exposure: input.exposure } : {}),
      ...(input.toolExposure ? { toolExposure: input.toolExposure } : {}),
      ...(server.override && server.config.toolExposure
        ? { inheritedToolExposure: server.config.toolExposure }
        : {}),
    },
    { override: server.override !== undefined },
  )
  return filePath
}

async function addServer(context: ServiceContext, input: McpAddServerInput) {
  const destination: McpWriteDestination =
    input.destination ?? (input.scope === 'global' ? 'openwaggle-global' : 'project-openwaggle')
  assertDestinationInScope(destination, input.scope)
  assertNoProjectAuth(destination, input.entry)
  const merged = await loadMcpMergedConfig(context.roots(input), context.reader)
  assertNameFree(merged.servers, input.name, { replace: input.replace === true })
  const validated = validateMcpServerEntry(input.name, input.entry, {
    allowSecretReferences: isOpenWaggleMcpConfigFile(destination),
  })
  if (!validated.ok) {
    throw new McpConfigurationError({ reason: 'validation', message: validated.error })
  }
  assertPiReadableDestination(destination, validated.server.transport)
  const filePath = await fileFor(context, input, destination)
  addMcpServerEntry(filePath, input.name, input.entry)
  return filePath
}

function orphanContext(context: ServiceContext, input: McpConfigurationScopeInput) {
  return { roots: context.roots(input), reader: context.reader }
}

/** Removes the server, then (best effort, each logged) its overrides that became orphans. */
async function removeServer(
  context: ServiceContext,
  input: McpRemoveServerInput,
  knownProjects: readonly string[],
  changed: (filePath: string) => void,
) {
  const server = await findServer(context, input, input.name)
  removeMcpServerEntry(server.source.path, input.name)
  changed(server.source.path)
  for (const filePath of await removeOrphanedOverrides(orphanContext(context, input), input.name)) {
    changed(filePath)
  }
  if (server.scope !== 'global') return []
  for (const projectPath of new Set(knownProjects)) {
    if (projectPath === input.projectPath) continue
    const other = orphanContext(context, { projectPath })
    for (const filePath of await removeOrphanedOverrides(other, input.name)) changed(filePath)
  }
  return []
}

export function createFilesystemMcpConfigurationService(
  options: FilesystemMcpConfigurationOptions,
) {
  const context: ServiceContext = {
    reader: options.reader ?? nodeMcpConfigFileReader,
    roots: (input) => ({
      homeDir: options.homeDir,
      piAgentDir: options.piAgentDir,
      projectPath: input.projectPath,
    }),
  }
  const listeners = new Set<(filePath: string) => void>()
  const notify = (filePath: string) => {
    for (const listener of listeners) listener(filePath)
  }
  // `changed` notes a file as soon as it is written, so it is announced (warm connections closed,
  // Settings refreshed) even when a later step of the operation fails.
  const write = (
    operation: (changed: (filePath: string) => void) => Promise<string | readonly string[]>,
  ) =>
    Effect.tryPromise({
      try: async () => {
        const noted: string[] = []
        try {
          const returned = await operation((filePath) => noted.push(filePath))
          noted.push(...(typeof returned === 'string' ? [returned] : returned))
        } finally {
          // Each file is its own: one left empty is removed, then announced.
          await Promise.all(
            [...new Set(noted)].map(async (filePath) => {
              await removeEmptyOpenWaggleProjectFile(filePath, options.homeDir)
              notify(filePath)
            }),
          )
        }
      },
      catch: (error) =>
        error instanceof McpConfigurationError
          ? error
          : new McpConfigurationError({ reason: 'io', message: describe(error) }),
    })

  const shape: McpConfigurationServiceShape = {
    getView: (input) =>
      Effect.tryPromise({
        try: () => buildMcpConfigurationView(context.roots(input), context.reader, input),
        catch: (error) => new McpConfigurationError({ reason: 'io', message: describe(error) }),
      }),
    setServerEnabled: (input) => write(() => setEnabled(context, input)),
    setServerExposure: (input) => write(() => setExposure(context, input)),
    addServer: (input) => write(() => addServer(context, input)),
    removeServer: (input) =>
      Effect.promise(async () => (await options.knownProjectPaths?.().catch(() => [])) ?? []).pipe(
        Effect.flatMap((projects) =>
          write((changed) => removeServer(context, input, projects, changed)),
        ),
      ),
    removeOrphanedOverride: (input) =>
      write(() => removeOrphanedOverride(orphanContext(context, input), input)),
    changed: notify,
    onChange: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
  return shape
}
