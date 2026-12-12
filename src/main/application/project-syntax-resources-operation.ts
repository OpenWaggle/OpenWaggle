/**
 * The syntax themes, languages and appearances a project keeps under `.openwaggle/`, read by the
 * Session Host where the project lives (ADR 0079). The window merges them over the person's own
 * imported resources, which stay in the window's profile.
 */
import type { SyntaxResourceCatalog } from '@shared/types/syntax-resources'
import * as Effect from 'effect/Effect'
import { ProjectSyntaxCatalogReader } from '../ports/project-syntax-catalog-reader'
import { whenFolderMissing } from './folder-missing-answer'
import { authorizeHostUiWorkspaceProject } from './workspace-project-authorization'

/** What a Session folder that is gone keeps: nothing, so the person's own resources still load. */
const NO_PROJECT_RESOURCES: SyntaxResourceCatalog = { themes: [], languages: [], appearances: [] }

export function listProjectSyntaxResourcesOperation(rawProjectPath: unknown) {
  return whenFolderMissing(
    rawProjectPath,
    Effect.gen(function* () {
      const projectPath = yield* authorizeHostUiWorkspaceProject(rawProjectPath)
      const reader = yield* ProjectSyntaxCatalogReader
      return yield* reader.read(projectPath)
    }),
    () => NO_PROJECT_RESOURCES,
  )
}
