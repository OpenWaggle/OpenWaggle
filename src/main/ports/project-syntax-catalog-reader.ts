import type { SyntaxResourceCatalog } from '@shared/types/syntax-resources'
import { Context, type Effect } from 'effect'

/** Reads the syntax themes, languages and appearances a project keeps under `.openwaggle/`. */
export interface ProjectSyntaxCatalogReaderShape {
  readonly read: (projectPath: string) => Effect.Effect<SyntaxResourceCatalog, Error>
}

export class ProjectSyntaxCatalogReader extends Context.Service<
  ProjectSyntaxCatalogReader,
  ProjectSyntaxCatalogReaderShape
>()('@openwaggle/ProjectSyntaxCatalogReader') {}
