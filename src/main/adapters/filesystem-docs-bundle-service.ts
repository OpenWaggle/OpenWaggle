import { safeDecodeUnknown } from '@shared/schema'
import { installedDocsManifestSchema } from '@shared/schemas/docs'
import type { FirstPartyDocTopic } from '@shared/types/docs'
import { Layer } from 'effect'
import * as Effect from 'effect/Effect'
import { appLifecycle } from '../host-shell/app-lifecycle'
import { appPaths } from '../host-shell/app-paths'
import { DocsBundleError } from '../errors'
import { DocsBundleService, type LoadedDocsBundle } from '../ports/docs-bundle-service'
import { platformPath } from '../platform/platform-services'
import { readFileText } from './platform-file-access'

const INSTALLED_DOCS_DIR = 'openwaggle-docs'
const INSTALLED_DOCS_INDEX = 'index.json'

/**
 * The installed docs, found from the app, not from the working directory: a Host the CLI starts
 * keeps the CLI's, often a project's. Packaged, `extraResources` puts them in the resources folder
 * (`process.resourcesPath`, or the folder holding the app archive, `appRoot`, where Electron sets
 * none); unpackaged, `docs:generate` writes them to the checkout's `build/`.
 */
function getBundleRootPath() {
  const path = platformPath()
  const appRoot = appPaths.appRoot()
  if (appLifecycle.isPackaged()) {
    const resourcesPath: string | undefined = process.resourcesPath
    return path.join(resourcesPath ?? path.dirname(appRoot), INSTALLED_DOCS_DIR)
  }

  return path.join(appRoot, 'build', INSTALLED_DOCS_DIR)
}

async function loadBundle() {
  const path = platformPath()
  const bundlePath = getBundleRootPath()
  const rawManifest = await readFileText(path.join(bundlePath, INSTALLED_DOCS_INDEX))
  const parsed: unknown = JSON.parse(rawManifest)
  const decoded = safeDecodeUnknown(installedDocsManifestSchema, parsed)
  if (!decoded.success) {
    throw new Error(decoded.issues.join('; '))
  }

  return {
    bundlePath,
    generatedAt: decoded.data.generatedAt,
    topics: decoded.data.topics.map((topic) => ({
      topic: topic.topic,
      source: topic.source,
      group: topic.group,
      title: topic.title,
      ...(topic.description !== undefined ? { description: topic.description } : {}),
      ...(topic.section !== undefined ? { section: topic.section } : {}),
      order: topic.order,
      path: path.join(bundlePath, topic.bundlePath),
      bundlePath: topic.bundlePath,
      sourcePath: topic.sourcePath,
      aliases: topic.aliases,
      keywords: topic.keywords,
      contentHash: topic.contentHash,
    })),
  } satisfies LoadedDocsBundle
}

function docsBundleError(operation: string) {
  return (cause: unknown) => new DocsBundleError({ operation, cause })
}

export const FilesystemDocsBundleLive = Layer.succeed(
  DocsBundleService,
  DocsBundleService.of({
    getBundlePath: () => Effect.succeed(getBundleRootPath()),
    loadBundle: () =>
      Effect.tryPromise({
        try: loadBundle,
        catch: docsBundleError('load-installed-docs'),
      }),
    listTopics: () =>
      Effect.tryPromise({
        try: async () => (await loadBundle()).topics,
        catch: docsBundleError('list-installed-docs'),
      }),
    resolveTopic: (topic: FirstPartyDocTopic) =>
      Effect.tryPromise({
        try: async () => {
          const topics = (await loadBundle()).topics
          return topics.find((candidate) => candidate.topic === topic) ?? null
        },
        catch: docsBundleError('resolve-installed-doc-topic'),
      }),
  }),
)
