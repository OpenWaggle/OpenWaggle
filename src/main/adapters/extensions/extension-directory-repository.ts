import {
  EXTENSIONS_DIRECTORY_LIMITS,
  EXTENSIONS_DIRECTORY_URL,
} from '@shared/extensions-directory/contract'
import { parseJsonUnknown, Schema, safeDecodeUnknown } from '@shared/schema'
import { Layer } from 'effect'
import * as Effect from 'effect/Effect'
import { env } from '../../env'
import { appLifecycle } from '../../host-shell/app-lifecycle'
import { appPaths } from '../../host-shell/app-paths'
import { packagedResourcesDirectory } from '../../packaged-resources'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import {
  type CachedExtensionDirectory,
  ExtensionDirectoryRepository,
} from '../../ports/extension-directory-repository'
import { requestFailureMessage } from '../../utils/describe-error'
import { fileText, fileTextIfPresent, writeFileAtomically } from '../platform-file-access'

/** The copy each release ships (`extraResources` in electron-builder.ts). */
const SNAPSHOT_RESOURCE = 'extensions-directory.json'
/** The same copy in a development checkout. */
const SNAPSHOT_CHECKOUT_PATH = ['build', 'extensions-directory.json'] as const
/** The copy kept from the last fetch, in the app data folder. */
const CACHE_FILE = 'extensions-directory-cache.json'
const FETCH_TIMEOUT_MS = 15_000
const MS_PER_SECOND = 1_000

const cacheFileSchema = Schema.Struct({
  fetchedAt: Schema.Number,
  text: Schema.String,
})

export type ExtensionDirectoryFetch = (url: string, init: RequestInit) => Promise<Response>

function failure(message: string, cause?: unknown) {
  return new Error(message, cause === undefined ? undefined : { cause })
}

async function readBoundedText(response: Response, limitBytes: number) {
  const declared = Number(response.headers.get('content-length') ?? Number.NaN)
  if (Number.isFinite(declared) && declared > limitBytes) {
    throw failure('The extension list from openwaggle.ai is larger than OpenWaggle accepts.')
  }
  if (!response.body) return ''
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      total += chunk.value.byteLength
      if (total > limitBytes) {
        throw failure('The extension list from openwaggle.ai is larger than OpenWaggle accepts.')
      }
      chunks.push(chunk.value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(bytes)
}

/** The published list's text: one GET, refused past the list's size limit or after 15 seconds. */
export async function fetchPublishedExtensionDirectory(
  fetchResource: ExtensionDirectoryFetch,
  url = EXTENSIONS_DIRECTORY_URL,
) {
  let response: Response
  try {
    response = await fetchResource(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      throw failure(
        `openwaggle.ai did not answer within ${String(FETCH_TIMEOUT_MS / MS_PER_SECOND)} seconds.`,
        error,
      )
    }
    throw failure(`Could not reach openwaggle.ai: ${requestFailureMessage(error)}`, error)
  }
  if (!response.ok) {
    throw failure(`openwaggle.ai answered the extension list request with HTTP ${response.status}.`)
  }
  return readBoundedText(response, EXTENSIONS_DIRECTORY_LIMITS.MAX_BYTES)
}

function snapshotPath() {
  const path = platformPath()
  return appLifecycle.isPackaged()
    ? path.join(packagedResourcesDirectory(appPaths.appRoot()), SNAPSHOT_RESOURCE)
    : path.resolve(process.cwd(), ...SNAPSHOT_CHECKOUT_PATH)
}

function attempt<A>(what: string, run: () => Promise<A>) {
  return Effect.tryPromise({
    try: run,
    catch: (cause) =>
      failure(`${what}: ${cause instanceof Error ? cause.message : String(cause)}`, cause),
  })
}

async function readCacheFile(cachePath: string) {
  const text = await runPlatformEffect(fileTextIfPresent(cachePath))
  if (text === undefined) return null
  const decoded = safeDecodeUnknown(cacheFileSchema, parseJsonUnknown(text))
  if (!decoded.success) throw failure(`${cachePath} is not an extension list copy.`)
  const cache: CachedExtensionDirectory = decoded.data
  return cache
}

export function makeFilesystemExtensionDirectoryRepository(options: {
  readonly cachePath: string
  readonly snapshotPath: string
  readonly overridePath: string | null
  readonly fetchResource: ExtensionDirectoryFetch
}) {
  const { overridePath } = options
  return ExtensionDirectoryRepository.of({
    fetchPublished: () =>
      Effect.tryPromise({
        try: () => fetchPublishedExtensionDirectory(options.fetchResource),
        catch: (cause) => (cause instanceof Error ? cause : failure(String(cause))),
      }),
    readCache: () =>
      attempt('The kept extension list could not be read', () => readCacheFile(options.cachePath)),
    writeCache: (cache) =>
      attempt('The extension list could not be kept', () =>
        runPlatformEffect(writeFileAtomically(options.cachePath, JSON.stringify(cache), {})),
      ),
    readSnapshot: () =>
      attempt('The shipped extension list could not be read', async () => {
        const text = await runPlatformEffect(fileTextIfPresent(options.snapshotPath))
        return text ?? null
      }),
    readOverride: () =>
      overridePath === null
        ? Effect.succeed(null)
        : attempt(`The automation extension list ${overridePath} could not be read`, () =>
            runPlatformEffect(fileText(overridePath)),
          ),
  })
}

/**
 * The file that replaces the list in an automated run (hidden QA and tests): the one
 * `OPENWAGGLE_AUTOMATION_EXTENSIONS_DIRECTORY` names, only while `OPENWAGGLE_AUTOMATION=1`, as
 * every other automation setting. Outside automation the variable is ignored, so a stray
 * environment cannot replace what Browse lists.
 */
export function automationExtensionDirectoryPath(environment: {
  readonly OPENWAGGLE_AUTOMATION?: string
  readonly OPENWAGGLE_AUTOMATION_EXTENSIONS_DIRECTORY?: string
}) {
  if (environment.OPENWAGGLE_AUTOMATION !== '1') return null
  return environment.OPENWAGGLE_AUTOMATION_EXTENSIONS_DIRECTORY ?? null
}

/**
 * The list from openwaggle.ai with its copy in the app data folder and the copy the release
 * ships, or, in an automated run, the file {@link automationExtensionDirectoryPath} names.
 */
export const FilesystemExtensionDirectoryRepositoryLive = Layer.sync(
  ExtensionDirectoryRepository,
  () =>
    makeFilesystemExtensionDirectoryRepository({
      cachePath: platformPath().join(appPaths.userData(), CACHE_FILE),
      snapshotPath: snapshotPath(),
      overridePath: automationExtensionDirectoryPath(env),
      fetchResource: (url, init) => fetch(url, init),
    }),
)
