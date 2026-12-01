import { decodeUnknownOrThrow, Schema, SchemaCheck } from '@shared/schema'
import * as Effect from 'effect/Effect'
import { loadProjectAgentsInstruction } from '../standards/agents-loader'
import { resolveAgentsChainForPath, resolveProjectRootAgents } from '../standards/agents-resolver'
import { hostHandle, typedHandle } from './typed-ipc'

const projectPathSchema = Schema.String.pipe(Schema.check(SchemaCheck.minLength(1)))

export function registerSkillsHandlers() {
  typedHandle('standards:get-status', (_event, rawProjectPath: string) =>
    Effect.gen(function* () {
      const projectPath = decodeUnknownOrThrow(projectPathSchema, rawProjectPath)
      const agents = yield* Effect.promise(() => loadProjectAgentsInstruction(projectPath))
      return {
        agents: agents.status,
        agentsPath: agents.filePath,
        ...(agents.error === undefined ? {} : { error: agents.error }),
      }
    }),
  )

  typedHandle(
    'standards:get-effective-agents',
    (_event, rawProjectPath: string, rawTargetPath?: string) =>
      Effect.gen(function* () {
        const projectPath = decodeUnknownOrThrow(projectPathSchema, rawProjectPath)
        if (typeof rawTargetPath === 'string' && rawTargetPath.trim().length > 0) {
          return yield* Effect.promise(() => resolveAgentsChainForPath(projectPath, rawTargetPath))
        }
        return yield* Effect.promise(() => resolveProjectRootAgents(projectPath))
      }),
  )

  hostHandle('skills:list')

  hostHandle('skills:set-enabled')

  hostHandle('skills:get-preview')
}
