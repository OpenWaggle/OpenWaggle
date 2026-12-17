import { homeDirectory } from './adapters/platform/platform-info'
import { platformPath } from './platform/platform-services'
import * as Effect from 'effect/Effect'
import { listConfiguredMcpServerNames } from './adapters/mcp/config/mcp-server-names'
import { readLegacyMcpServerNames } from './adapters/mcp/migration/legacy-server-names'
import {
  createPiAgentDefinitionModelResolver,
  loadPiUserAgentDefinitionModels,
} from './adapters/pi/agent-definition-model-resolver'
import { loadAgentDefinitionPiProjectServices } from './adapters/pi/agent-definition-semantic-catalog-services'
import type { OpenWagglePiExtensionSelectionServices } from './adapters/pi/openwaggle-pi-extension-selection'
import { webSearchRuntime } from './adapters/pi/web-access/web-search-runtime'
import type { AgentDefinitionModelResolver } from './agents/agent-definition-import-model'
import {
  BUILTIN_AND_NATIVE_TOOL_NAMES,
  WEB_ACCESS_TOOL_NAMES,
} from './agents/agent-definition-import-tool-names'
import { MCP_REACH_TOOL_NAMES } from './domain/agents/agent-tool-allowlist'
import { legacyMcpServerAliases } from './domain/mcp/migration/legacy-server-references'
import { readLiveEnv } from './env'
import { ExtensionLifecycleRepository } from './ports/extension-lifecycle-repository'
import { ExtensionManagerService } from './ports/extension-manager-service'
import { ExtensionProjectOverridesRepository } from './ports/extension-project-overrides-repository'

export interface LoadAgentDefinitionSemanticCatalogInput {
  /** Leave it out before a project is chosen: Pi's user models, built-in tools and user MCP. */
  readonly projectPath?: string
  readonly userHome: string
  /** Pi's agent directory; defaults to `PI_CODING_AGENT_DIR` for the real home, else `~/.pi/agent`. */
  readonly piAgentDir?: string
  readonly extensionSelectionServices?: OpenWagglePiExtensionSelectionServices
}

function piAgentDirFor(input: LoadAgentDefinitionSemanticCatalogInput) {
  if (input.piAgentDir) return input.piAgentDir
  const configured =
    input.userHome === homeDirectory() ? readLiveEnv().PI_CODING_AGENT_DIR : undefined
  return configured ?? platformPath().join(input.userHome, '.pi', 'agent')
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

async function loadDefaultExtensionSelectionServices() {
  const { runAppEffect } = await import('./runtime')
  return runAppEffect(
    Effect.gen(function* () {
      return {
        manager: yield* ExtensionManagerService,
        lifecycleRepository: yield* ExtensionLifecycleRepository,
        projectOverridesRepository: yield* ExtensionProjectOverridesRepository,
      } satisfies OpenWagglePiExtensionSelectionServices
    }),
  )
}

interface PiCatalog {
  readonly models?: readonly string[]
  readonly tools?: readonly string[]
  readonly skills?: readonly string[]
  readonly resolveModel?: AgentDefinitionModelResolver
  /** Servers Pi extensions register (`pi.registerMcpServer`), which Runs connect like configured ones. */
  readonly extensionMcpServers: readonly string[]
}

async function loadPiProjectCatalog(
  input: LoadAgentDefinitionSemanticCatalogInput,
  projectPath: string,
) {
  const extensionSelectionServices =
    input.extensionSelectionServices ?? (await loadDefaultExtensionSelectionServices())
  const services = await loadAgentDefinitionPiProjectServices(
    projectPath,
    extensionSelectionServices,
  )
  const extensions = services.resourceLoader.getExtensions()
  const extensionTools = extensions.extensions.flatMap((extension) => [...extension.tools.keys()])
  return {
    models: services.modelRuntime.getModels().map((model) => `${model.provider}/${model.id}`),
    skills: services.resourceLoader.getSkills().skills.map((skill) => skill.name),
    // Pi's codemode, tool search, and MCP resource tools load in every Session (ADR 0051).
    tools: [...BUILTIN_AND_NATIVE_TOOL_NAMES, ...MCP_REACH_TOOL_NAMES, ...extensionTools],
    resolveModel: createPiAgentDefinitionModelResolver(services.modelRuntime),
    extensionMcpServers: extensions.runtime.mcpServers.list().map((server) => server.name),
  } satisfies PiCatalog
}

/**
 * No project yet: no project skills or extension tools, so those stay unknown (undefined). The
 * bundled web-access tools are listed while web search is on as the last Run applied it (on by
 * default before any Run). A stale value only lists tools a Session may not offer: never wider.
 */
async function loadPiUserCatalog(input: LoadAgentDefinitionSemanticCatalogInput) {
  const { models, resolveModel } = await loadPiUserAgentDefinitionModels(piAgentDirFor(input))
  return {
    models,
    tools: [
      ...BUILTIN_AND_NATIVE_TOOL_NAMES,
      ...MCP_REACH_TOOL_NAMES,
      ...(webSearchRuntime().enabled ? WEB_ACCESS_TOOL_NAMES : []),
    ],
    resolveModel,
    extensionMcpServers: [],
  } satisfies PiCatalog
}

export async function loadAgentDefinitionSemanticCatalog(
  input: LoadAgentDefinitionSemanticCatalogInput,
) {
  const loadDiagnostics: string[] = []
  let pi: PiCatalog = { extensionMcpServers: [] }
  let mcpServers: readonly string[] | undefined

  try {
    pi = input.projectPath
      ? await loadPiProjectCatalog(input, input.projectPath)
      : await loadPiUserCatalog(input)
  } catch (error) {
    loadDiagnostics.push(`Pi project resources failed to load: ${message(error)}`)
  }

  try {
    // Validation is read-only: it reads the files as they are and never migrates them (the Host
    // migrates them when it starts; old instance IDs resolve through the recorded aliases).
    const configured = await listConfiguredMcpServerNames({
      homeDir: input.userHome,
      piAgentDir: piAgentDirFor(input),
      // With no project, the home folder stands in: its project files are the global ones.
      projectPath: input.projectPath ?? input.userHome,
    })
    // An unreadable file leaves the list incomplete; checking names against it would misreport.
    if (configured.errors.length === 0) {
      // A definition from before ADR 0051 may name a server by its old instance ID.
      const legacyNames = await readLegacyMcpServerNames(input.userHome)
      mcpServers = [
        ...configured.names,
        ...legacyMcpServerAliases(configured.names, legacyNames),
        ...pi.extensionMcpServers,
      ]
    } else loadDiagnostics.push(...configured.errors)
  } catch (error) {
    loadDiagnostics.push(`MCP project resources failed to load: ${message(error)}`)
  }

  return {
    ...(pi.models ? { models: pi.models } : {}),
    ...(pi.tools ? { tools: pi.tools } : {}),
    ...(pi.skills ? { skills: pi.skills } : {}),
    ...(mcpServers ? { mcpServers } : {}),
    ...(loadDiagnostics.length > 0 ? { loadDiagnostics } : {}),
    ...(pi.resolveModel ? { resolveModel: pi.resolveModel } : {}),
  }
}
