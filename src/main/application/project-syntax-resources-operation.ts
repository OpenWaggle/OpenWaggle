/**
 * The syntax themes, languages and appearances a project keeps under `.openwaggle/`, read by the
 * Session Host where the project lives (ADR 0079). The window merges them over the person's own
 * imported resources, which stay in the window's profile.
 */
import * as Effect from 'effect/Effect'
import { ProjectSyntaxCatalogReader } from '../ports/project-syntax-catalog-reader'
import { authorizeHostUiWorkspaceProject } from './workspace-project-authorization'

export function listProjectSyntaxResourcesOperation(rawProjectPath: unknown) {
  return Effect.gen(function* () {
    const projectPath = yield* authorizeHostUiWorkspaceProject(rawProjectPath)
    const reader = yield* ProjectSyntaxCatalogReader
    return yield* reader.read(projectPath)
  })
}
