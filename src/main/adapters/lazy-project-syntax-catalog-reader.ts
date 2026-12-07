import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { ProjectSyntaxCatalogReader } from '../ports/project-syntax-catalog-reader'

/** The catalog reader and its parsers load on the first project that asks, not with the Host. */
export const LazyProjectSyntaxCatalogReaderLive = Layer.succeed(ProjectSyntaxCatalogReader, {
  read: (projectPath) =>
    Effect.tryPromise({
      try: async () => {
        const [{ readProjectSyntaxCatalog }, { parseSyntaxThemeSource }] = await Promise.all([
          import('./syntax-resource-project-catalog'),
          import('./syntax-theme-import'),
        ])
        return readProjectSyntaxCatalog(projectPath, parseSyntaxThemeSource)
      },
      catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
    }),
})
