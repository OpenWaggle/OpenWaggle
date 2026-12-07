/**
 * The syntax themes, languages and appearances a project keeps under `.openwaggle/`, read by the
 * Session Host where the project lives (ADR 0079). The window merges them over the person's own
 * imported resources, which stay in the window's profile.
 */
import * as Effect from 'effect/Effect'
import { authorizeHostUiWorkspaceProject } from './workspace-project-authorization'

export function listProjectSyntaxResourcesOperation(rawProjectPath: unknown) {
  return Effect.gen(function* () {
    const projectPath = yield* authorizeHostUiWorkspaceProject(rawProjectPath)
    return yield* Effect.tryPromise({
      try: async () => {
        // The parsers load on the first project that asks, not with the Host.
        const [{ readProjectSyntaxCatalog }, { parseSyntaxThemeSource }] = await Promise.all([
          import('../adapters/syntax-resource-project-catalog'),
          import('../adapters/syntax-theme-import'),
        ])
        return readProjectSyntaxCatalog(projectPath, parseSyntaxThemeSource)
      },
      catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
    })
  })
}
