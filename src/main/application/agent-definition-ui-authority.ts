import * as Effect from 'effect/Effect'
import { decodeUnknownExactOrThrow, type SchemaType } from '@shared/schema'
import { agentDefinitionManagementCommandSchema } from '@shared/schemas/agent-definition-management'
import type { AgentDefinitionScope } from '@shared/types/agent-definition'
import { realPathAsStored } from '../adapters/filesystem/real-path-as-stored'
import { homeDirectory } from '../adapters/platform/platform-info'
import { isDiscoverableAgentDefinitionSource } from '../agents/agent-definition-import-roots'
import { runPlatformEffect } from '../platform/platform-services'

const selectedSourcesBySender = new Map<number, Set<string>>()

/** Compared with other canonical paths, so in the letter case the file system stores. */
function canonicalPath(candidate: string) {
  return realPathAsStored(candidate)
}

async function canonicalExistingPath(candidate: string, label: string) {
  try {
    return await runPlatformEffect(canonicalPath(candidate))
  } catch {
    throw new Error(`${label} is not an existing filesystem path.`)
  }
}

export async function rememberAgentDefinitionImportSource(senderId: number, sourcePath: string) {
  const canonical = await canonicalExistingPath(sourcePath, 'Selected import source')
  const sources = selectedSourcesBySender.get(senderId) ?? new Set<string>()
  sources.add(canonical)
  selectedSourcesBySender.set(senderId, sources)
  return canonical
}

export function forgetAgentDefinitionImportSources(senderId: number) {
  selectedSourcesBySender.delete(senderId)
}

export function listAgentDefinitionImportSources(senderId: number) {
  return [...(selectedSourcesBySender.get(senderId) ?? [])]
}

async function knownProjectsInclude(
  knownProjectPaths: readonly string[],
  canonicalProjectPath: string,
) {
  const canonicalKnownProjects = await runPlatformEffect(
    Effect.forEach(
      knownProjectPaths,
      (candidate) => canonicalPath(candidate).pipe(Effect.orElseSucceed(() => null)),
      { concurrency: 'unbounded' },
    ),
  )
  return canonicalKnownProjects.includes(canonicalProjectPath)
}

interface AgentDefinitionUiCommandInput {
  readonly senderId: number
  readonly command: unknown
  readonly knownProjectPaths: readonly string[]
  readonly isKnownProjectPath?: (requestedPath: string, canonicalPath: string) => Promise<boolean>
  readonly selectedSourcePaths?: readonly string[]
  /** The home whose tool folders count as discovered sources; defaults to the real one. */
  readonly userHome?: string
  readonly resolveRefreshSourcePath?: (
    projectPath: string,
    name: string,
    scope?: AgentDefinitionScope,
  ) => Promise<string | undefined>
}

type KnownProjects = Pick<AgentDefinitionUiCommandInput, 'knownProjectPaths' | 'isKnownProjectPath'>

async function assertKnownProject(
  input: KnownProjects,
  requestedPath: string,
  canonicalPath: string,
) {
  if (
    !(await knownProjectsInclude(input.knownProjectPaths, canonicalPath)) &&
    !(await input.isKnownProjectPath?.(requestedPath, canonicalPath))
  ) {
    throw new Error('Agent definitions may only be managed for an OpenWaggle project.')
  }
}

/** The canonical path of a project OpenWaggle knows, or an error for any other folder. */
export async function authorizeAgentDefinitionProject(
  input: KnownProjects & { readonly projectPath: string },
) {
  const canonicalProjectPath = await canonicalExistingPath(input.projectPath, 'Agent project')
  await assertKnownProject(input, input.projectPath, canonicalProjectPath)
  return canonicalProjectPath
}

type DecodedCommand = SchemaType<typeof agentDefinitionManagementCommandSchema>
type ImportCommand = Extract<DecodedCommand, { readonly operation: 'import-plan' | 'import-apply' }>

/**
 * An import source the person picked in OpenWaggle's file dialog, or a file in another tool's
 * Agent folder that the first-run dialog found (`agent-definitions:discover-imports`).
 */
async function assertImportSource(input: {
  readonly ui: AgentDefinitionUiCommandInput
  readonly selectedSourcePaths: ReadonlySet<string> | undefined
  readonly canonicalSourcePath: string
  readonly canonicalProjectPath?: string
}) {
  if (input.selectedSourcePaths?.has(input.canonicalSourcePath)) return
  const discovered = await isDiscoverableAgentDefinitionSource({
    sourcePath: input.canonicalSourcePath,
    userHome: input.ui.userHome ?? homeDirectory(),
    ...(input.canonicalProjectPath ? { projectPath: input.canonicalProjectPath } : {}),
  })
  if (!discovered) {
    throw new Error('Select this Agent definition source in OpenWaggle before importing it.')
  }
}

/** A user-scope import needs no project: the first-run dialog runs before one is chosen. */
async function authorizeImport(
  input: AgentDefinitionUiCommandInput,
  command: ImportCommand,
  selectedSourcePaths: ReadonlySet<string> | undefined,
) {
  if (!('projectPath' in command)) {
    const canonicalSourcePath = await canonicalExistingPath(command.sourcePath, 'Import source')
    await assertImportSource({ ui: input, selectedSourcePaths, canonicalSourcePath })
    return { ...command, sourcePath: canonicalSourcePath }
  }
  const canonicalProjectPath = await authorizeAgentDefinitionProject({
    ...input,
    projectPath: command.projectPath,
  })
  const canonicalSourcePath = await canonicalExistingPath(command.sourcePath, 'Import source')
  await assertImportSource({
    ui: input,
    selectedSourcePaths,
    canonicalSourcePath,
    canonicalProjectPath,
  })
  return { ...command, projectPath: canonicalProjectPath, sourcePath: canonicalSourcePath }
}

/** The import sources the person picked: the ones given, or the ones remembered for the sender. */
async function selectedImportSources(input: AgentDefinitionUiCommandInput) {
  if (!input.selectedSourcePaths) return selectedSourcesBySender.get(input.senderId)
  const canonical = await Promise.all(
    input.selectedSourcePaths.map((sourcePath) =>
      canonicalExistingPath(sourcePath, 'Selected import source'),
    ),
  )
  return new Set(canonical)
}

export async function authorizeAgentDefinitionUiCommand(input: AgentDefinitionUiCommandInput) {
  const command = decodeUnknownExactOrThrow(agentDefinitionManagementCommandSchema, input.command)
  if (command.operation === 'import-plan' || command.operation === 'import-apply') {
    return authorizeImport(input, command, await selectedImportSources(input))
  }
  if (command.operation === 'write' && command.document.import) {
    throw new Error('Import provenance is managed by OpenWaggle and cannot be written by the UI.')
  }
  const canonicalProjectPath = await authorizeAgentDefinitionProject({
    ...input,
    projectPath: command.projectPath,
  })
  if (command.operation === 'refresh-plan' || command.operation === 'refresh-apply') {
    const sourcePath = await input.resolveRefreshSourcePath?.(
      canonicalProjectPath,
      command.name,
      command.scope,
    )
    if (!sourcePath) throw new Error('This Agent definition has no refreshable import source.')
    const canonicalSourcePath = await canonicalExistingPath(sourcePath, 'Import source')
    const selectedSourcePaths = await selectedImportSources(input)
    if (!selectedSourcePaths?.has(canonicalSourcePath)) {
      throw new Error('Select this Agent definition source in OpenWaggle before refreshing it.')
    }
  }
  return { ...command, projectPath: canonicalProjectPath }
}
