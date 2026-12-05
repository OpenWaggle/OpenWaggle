import * as Effect from 'effect/Effect'
import { agentDefinitionTogglesForProject } from '../agents/agent-definition-toggle-settings'
import { loadProjectConfigStrict } from '../config/project-config'
import { resolveSessionHostProjectPolicy } from '../domain/session-control/session-host-policy'
import { SessionLifecyclePreparationError } from '../errors'
import type { ThinkingLevelDefaultServiceShape } from '../ports/thinking-level-default-service'

export function lifecycleAgentToggles(
  byProject: Parameters<typeof agentDefinitionTogglesForProject>[0],
  projectPath: string,
) {
  return Effect.promise(() => agentDefinitionTogglesForProject(byProject, projectPath))
}

export function loadLifecyclePolicy(
  settings: Parameters<typeof resolveSessionHostProjectPolicy>[0],
  projectPath: string,
) {
  return Effect.tryPromise({
    try: () => loadProjectConfigStrict(projectPath),
    catch: (cause) =>
      new SessionLifecyclePreparationError({
        operation: 'load-project-session-host-policy',
        cause,
      }),
  }).pipe(
    Effect.map((projectConfig) => ({
      policy: resolveSessionHostProjectPolicy(settings, projectPath, projectConfig.sessionHost),
      projectProviders: projectConfig.providers,
      ...(projectConfig.defaultModel === undefined
        ? {}
        : { projectDefaultModel: projectConfig.defaultModel }),
    })),
  )
}

/** A new Session starts from Pi's global default thinking level, never a project-level one. */
export function defaultThinkingLevel(defaults: ThinkingLevelDefaultServiceShape) {
  return defaults
    .getDefault()
    .pipe(
      Effect.mapError(
        (cause) =>
          new SessionLifecyclePreparationError({ operation: 'read-default-thinking-level', cause }),
      ),
    )
}
