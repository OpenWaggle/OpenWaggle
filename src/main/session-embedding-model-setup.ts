import {
  configureDefaultSessionEmbeddingModelFiles,
  SESSION_EMBEDDING_MODEL,
  SESSION_EMBEDDING_MODEL_RESOURCE_DIRECTORY,
} from './adapters/multilingual-e5-session-embedding-model'
import { appLifecycle } from './desktop-shell/app-lifecycle'
import { appPaths } from './desktop-shell/app-paths'
import { packagedResourcesDirectory } from './packaged-resources'
import { platformPath } from './platform/platform-services'

/** Under userData: every Build channel and every update shares one download per model revision. */
export const SESSION_EMBEDDING_MODEL_DOWNLOAD_DIRECTORY = ['models', 'session-embedding'] as const

/**
 * The Session embedding model is fetched on first use, not shipped (session-embedding-model-files.ts).
 * A copy beside the app is still used: in a package's resources, or the one `bun run
 * prepare:semantic-model` writes to `build/` for a development checkout.
 */
export function configureSessionEmbeddingModel() {
  const path = platformPath()
  // Electron-only, so resourcesPath is set; the shared helper keeps one rule for shipped files.
  const bundled = appLifecycle.isPackaged()
    ? path.join(
        packagedResourcesDirectory(appPaths.appRoot()),
        SESSION_EMBEDDING_MODEL_RESOURCE_DIRECTORY,
      )
    : path.join(__dirname, '..', '..', 'build', SESSION_EMBEDDING_MODEL_RESOURCE_DIRECTORY)
  configureDefaultSessionEmbeddingModelFiles({
    downloadDirectory: () =>
      path.join(
        appPaths.userData(),
        ...SESSION_EMBEDDING_MODEL_DOWNLOAD_DIRECTORY,
        SESSION_EMBEDDING_MODEL.revision,
      ),
    bundledDirectory: bundled,
  })
}
