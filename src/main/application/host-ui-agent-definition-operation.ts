import { decodeUnknownResult, Schema, safeDecodeUnknown, unknownField } from '@shared/schema'
import { agentDefinitionImportDiscoveryRequestSchema } from '@shared/schemas/agent-definition-management'
import { isRecord } from '@shared/utils/validation'
import * as Effect from 'effect/Effect'
import * as Result from 'effect/Result'
import { homeDirectory } from '../adapters/platform/platform-info'
import { loadAgentDefinitionSemanticCatalog } from '../agent-definition-semantic-catalog-loader'
import { resolveAgentDefinition } from '../agents/agent-definition-catalog'
import { discoverAgentDefinitionImports } from '../agents/agent-definition-import-discovery'
import { executeAgentDefinitionManagement } from '../agents/agent-definition-management'
import { SessionRepository } from '../ports/session-repository'
import { SettingsService } from '../services/settings-service'
import {
  authorizeAgentDefinitionProject,
  authorizeAgentDefinitionUiCommand,
} from './agent-definition-ui-authority'
import { invalidHostUiInput } from './host-ui-operation-validation'

export interface HostUiAgentDefinitionOperationDependencies {
  readonly authorize?: typeof authorizeAgentDefinitionUiCommand
  readonly execute?: typeof executeAgentDefinitionManagement
  readonly resolve?: typeof resolveAgentDefinition
}

/** A command with the source paths the user selected; the command is decoded by its operation. */
const agentDefinitionInputSchema = Schema.Struct({
  command: unknownField,
  selectedSourcePaths: Schema.Array(Schema.String),
})

export function decodeAgentDefinitionInput(value: unknown) {
  if (!isRecord(value) || !Object.hasOwn(value, 'command')) {
    return { command: value, selectedSourcePaths: undefined }
  }
  const decoded = safeDecodeUnknown(agentDefinitionInputSchema, value)
  if (!decoded.success) return null
  return { command: decoded.data.command, selectedSourcePaths: decoded.data.selectedSourcePaths }
}

/** The projects an Agent definition request may name: the Settings ones and the Host's. */
function knownAgentDefinitionProjects() {
  return Effect.gen(function* () {
    const repository = yield* SessionRepository
    const settings = yield* (yield* SettingsService).get()
    return {
      knownProjectPaths: [
        ...(settings.projectPath ? [settings.projectPath] : []),
        ...settings.recentProjects,
      ].filter((projectPath): projectPath is string => typeof projectPath === 'string'),
      isKnownProjectPath: (requestedPath: string, canonicalPath: string) =>
        Effect.runPromise(repository.hasActiveProjectPath([requestedPath, canonicalPath])),
    }
  })
}

export interface HostUiAgentDefinitionDiscoveryDependencies {
  readonly userHome?: string
  readonly loadSemanticCatalog?: typeof loadAgentDefinitionSemanticCatalog
}

/**
 * `agent-definitions:discover-imports`: other tools' Agent definition files on the Host's
 * computer, each planned for import. With no project (the first-run dialog runs before one is
 * chosen) it reads the user's folders and plans user-scope imports; a project adds its folders.
 */
export function discoverHostUiAgentDefinitionImports(
  rawRequest: unknown,
  dependencies: HostUiAgentDefinitionDiscoveryDependencies = {},
) {
  return Effect.gen(function* () {
    const decoded = decodeUnknownResult(
      agentDefinitionImportDiscoveryRequestSchema,
      rawRequest ?? {},
      { onExcessProperty: 'error' },
    )
    if (Result.isFailure(decoded)) {
      return yield* invalidHostUiInput('Agent definition discovery request is invalid.')
    }
    const request = decoded.success
    const targetScope = request.targetScope ?? 'user'
    const rawProjectPath = request.projectPath
    if (targetScope !== 'user' && !rawProjectPath) {
      return yield* invalidHostUiInput(`Importing into the ${targetScope} scope needs a project.`)
    }
    const known = yield* knownAgentDefinitionProjects()
    const projectPath = rawProjectPath
      ? yield* Effect.promise(() =>
          authorizeAgentDefinitionProject({ ...known, projectPath: rawProjectPath }),
        )
      : undefined
    const userHome = dependencies.userHome ?? homeDirectory()
    const loadSemanticCatalog =
      dependencies.loadSemanticCatalog ?? loadAgentDefinitionSemanticCatalog
    return yield* Effect.promise(async () =>
      discoverAgentDefinitionImports({
        userHome,
        ...(projectPath ? { projectPath } : {}),
        targetScope,
        now: Date.now(),
        semanticCatalog: await loadSemanticCatalog({
          userHome,
          ...(projectPath ? { projectPath } : {}),
        }),
      }),
    )
  })
}

export function manageHostUiAgentDefinitions(
  input: {
    readonly senderId: number
    readonly command: unknown
    readonly selectedSourcePaths?: readonly string[]
  },
  dependencies: HostUiAgentDefinitionOperationDependencies = {},
) {
  const authorize = dependencies.authorize ?? authorizeAgentDefinitionUiCommand
  const execute = dependencies.execute ?? executeAgentDefinitionManagement
  const resolve = dependencies.resolve ?? resolveAgentDefinition
  return Effect.gen(function* () {
    const known = yield* knownAgentDefinitionProjects()
    const authorized = yield* Effect.promise(() =>
      authorize({
        senderId: input.senderId,
        command: input.command,
        ...(input.selectedSourcePaths ? { selectedSourcePaths: input.selectedSourcePaths } : {}),
        ...known,
        resolveRefreshSourcePath: async (projectPath, name, scope) => {
          const definition = await resolve({ projectPath, name, ...(scope ? { scope } : {}) })
          return definition.import?.sourcePath
        },
      }),
    )
    return yield* Effect.promise(() =>
      execute(authorized, {
        loadSemanticCatalog: loadAgentDefinitionSemanticCatalog,
      }),
    )
  })
}
