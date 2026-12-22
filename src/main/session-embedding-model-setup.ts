import {
  configureDefaultSessionEmbeddingModelFiles,
  SESSION_EMBEDDING_MODEL,
  SESSION_EMBEDDING_MODEL_RESOURCE_DIRECTORY,
} from './adapters/multilingual-e5-session-embedding-model'
import { appLifecycle } from './host-shell/app-lifecycle'
import { appPaths } from './host-shell/app-paths'
import { packagedResourcesDirectory } from './packaged-resources'
import { platformPath } from './platform/platform-services'

/** Under userData: every Build channel and every update shares one download per model revision. */
export const SESSION_EMBEDDING_MODEL_DOWNLOAD_DIRECTORY = ['models', 'session-embedding'] as const

/**
 * The Session embedding model is fetched on first use, not shipped (session-embedding-model-files.ts).
 * A copy beside the app is still used: in a package's resources (`process.resourcesPath`, or
 * `dirname(appRoot)` in a standalone Node Host, ADR 0095), or the one `bun run
 * prepare:semantic-model` writes to `build/` for a development checkout.
 */
export function resolveSessionEmbeddingModelDirectories() {
  const path = platformPath()
  const appRoot = appPaths.appRoot()
  const bundledDirectory = appLifecycle.isPackaged()
    ? path.join(packagedResourcesDirectory(appRoot), SESSION_EMBEDDING_MODEL_RESOURCE_DIRECTORY)
    : path.join(appRoot, 'build', SESSION_EMBEDDING_MODEL_RESOURCE_DIRECTORY)
  return {
    downloadDirectory: () =>
      path.join(
        appPaths.userData(),
        ...SESSION_EMBEDDING_MODEL_DOWNLOAD_DIRECTORY,
        SESSION_EMBEDDING_MODEL.revision,
      ),
    bundledDirectory,
  }
}

export function configureSessionEmbeddingModel() {
  configureDefaultSessionEmbeddingModelFiles(resolveSessionEmbeddingModelDirectories())
}
