/**
 * A project's AGENTS.md files, read by the Session Host where the project lives (ADR 0079).
 */
import * as Effect from 'effect/Effect'
import { requiredHostUiString } from './host-ui-operation-validation'

/** The AGENTS.md readers load with the first Settings request, not with the Host. */
function agentsLoader() {
  return Effect.promise(() => import('../standards/agents-loader'))
}

function agentsResolver() {
  return Effect.promise(() => import('../standards/agents-resolver'))
}

export function getStandardsStatusOperation(rawProjectPath: unknown) {
  return Effect.gen(function* () {
    const projectPath = yield* requiredHostUiString(rawProjectPath, 'Project path')
    const { loadProjectAgentsInstruction } = yield* agentsLoader()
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
    const { resolveAgentsChainForPath, resolveProjectRootAgents } = yield* agentsResolver()
    if (typeof rawTargetPath === 'string' && rawTargetPath.trim().length > 0) {
      return yield* Effect.promise(() => resolveAgentsChainForPath(projectPath, rawTargetPath))
    }
    return yield* Effect.promise(() => resolveProjectRootAgents(projectPath))
  })
}
