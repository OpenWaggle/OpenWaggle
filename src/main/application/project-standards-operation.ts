/**
 * A project's AGENTS.md files, read by the Session Host where the project lives (ADR 0079).
 */
import * as Effect from 'effect/Effect'
import { loadProjectAgentsInstruction } from '../standards/agents-loader'
import { resolveAgentsChainForPath, resolveProjectRootAgents } from '../standards/agents-resolver'
import { requiredHostUiString } from './host-ui-operation-validation'

export function getStandardsStatusOperation(rawProjectPath: unknown) {
  return Effect.gen(function* () {
    const projectPath = yield* requiredHostUiString(rawProjectPath, 'Project path')
    const agents = yield* Effect.promise(() => loadProjectAgentsInstruction(projectPath))
    return {
      agents: agents.status,
      agentsPath: agents.filePath,
      ...(agents.error === undefined ? {} : { error: agents.error }),
    }
  })
}

/** The AGENTS.md chain that applies to `rawTargetPath`, or the project root's without one. */
export function getEffectiveAgentsOperation(rawProjectPath: unknown, rawTargetPath?: unknown) {
  return Effect.gen(function* () {
    const projectPath = yield* requiredHostUiString(rawProjectPath, 'Project path')
    if (typeof rawTargetPath === 'string' && rawTargetPath.trim().length > 0) {
      return yield* Effect.promise(() => resolveAgentsChainForPath(projectPath, rawTargetPath))
    }
    return yield* Effect.promise(() => resolveProjectRootAgents(projectPath))
  })
}
