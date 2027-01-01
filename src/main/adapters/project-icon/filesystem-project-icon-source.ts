import { parseJsonUnknown, Schema, safeDecodeUnknown, SchemaCheck } from '@shared/schema'
import { Layer } from 'effect'
import * as Effect from 'effect/Effect'
import * as Semaphore from 'effect/Semaphore'
import { appPaths } from '../../desktop-shell/app-paths'
import { createLogger } from '../../logger'
import {
  PlatformServicesLive,
  platformPath,
  runPlatformEffect,
} from '../../platform/platform-services'
import { type CachedProjectAvatar, ProjectIconSource } from '../../ports/project-icon-source'
import { requestFailureMessage } from '../../utils/describe-error'
import { fileTextIfPresent, writeFileAtomically } from '../platform-file-access'
import { type AvatarFetch, fetchGitHubAvatar } from './github-avatar'
import { makeExpiringPromiseCache } from './expiring-promise-cache'
import { findProjectIconFile } from './project-icon-files'
import { readProjectGitHubOwner } from './project-git-origin'

const logger = createLogger('project-icon')

/**
 * How long a project's folder lookup, found or not, is reused. The sidebar and the new session
 * picker ask for every project at once and again on each remount, and a project with no icon
 * costs thousands of file checks (PR #825 review).
 */
const LOCAL_ICON_TTL_MS = 60_000
/** Folder lookups that run at once; the rest wait their turn. */
const MAX_CONCURRENT_LOCAL_LOOKUPS = 4
/** Projects whose found image is kept; each may hold up to about 700 KB. */
const MAX_KEPT_LOCAL_ICONS = 64
/**
 * Projects remembered to have no icon. The answer is a few bytes, and the sidebar asks every
 * project in turn, so this holds more than any project list.
 */
const MAX_KEPT_MISSING_ICONS = 2_048
/**
 * How long one owner's download, image or failure, is shared. Thirty projects of one organisation
 * ask for the same avatar at once, and an offline or refused download is not retried on every ask.
 */
const AVATAR_DOWNLOAD_TTL_MS = 5 * 60_000
const MAX_KEPT_AVATAR_DOWNLOADS = 64
/** Avatar downloads that run at once, whatever their owners; the rest wait their turn. */
const MAX_CONCURRENT_AVATAR_DOWNLOADS = 4

const CACHE_FOLDER = 'project-icons'
const AVATAR_CACHE_FOLDER = 'github-avatars'

const cachedAvatarSchema = Schema.Struct({
  fetchedAt: Schema.Number,
  dataUrl: Schema.String.pipe(Schema.check(SchemaCheck.pattern(/^data:image\//u))),
})

export interface FilesystemProjectIconSourceOptions {
  /** Where the avatars are kept: a folder under the app's user data directory. */
  readonly cacheDirectory: string
  readonly fetchResource: AvatarFetch
  /** Milliseconds now; a test passes its own clock. */
  readonly now?: () => number
}

export function makeFilesystemProjectIconSource(options: FilesystemProjectIconSourceOptions) {
  const avatarFile = (owner: string) =>
    platformPath().join(options.cacheDirectory, AVATAR_CACHE_FOLDER, `${owner.toLowerCase()}.json`)

  const now = options.now ?? Date.now
  const lookups = Semaphore.makeUnsafe(MAX_CONCURRENT_LOCAL_LOOKUPS)
  const localIcons = makeExpiringPromiseCache<string | null>({
    ttlMs: LOCAL_ICON_TTL_MS,
    maxEntries: MAX_KEPT_LOCAL_ICONS,
    now,
  })
  const missingIcons = makeExpiringPromiseCache<true>({
    ttlMs: LOCAL_ICON_TTL_MS,
    maxEntries: MAX_KEPT_MISSING_ICONS,
    now,
  })
  const avatarDownloads = makeExpiringPromiseCache<string | null>({
    ttlMs: AVATAR_DOWNLOAD_TTL_MS,
    maxEntries: MAX_KEPT_AVATAR_DOWNLOADS,
    now,
  })
  // Writes in progress per owner: the projects that share one download write the file once.
  const avatarWrites = new Map<string, Promise<void>>()
  const downloads = Semaphore.makeUnsafe(MAX_CONCURRENT_AVATAR_DOWNLOADS)
  const download = (owner: string) =>
    Effect.runPromise(
      downloads.withPermits(1)(
        Effect.promise(() =>
          fetchGitHubAvatar(owner, options.fetchResource).catch((error: unknown) => {
            logger.info('A project avatar could not be downloaded', {
              owner,
              reason: requestFailureMessage(error),
            })
            return null
          }),
        ),
      ),
    )
  const lookUp = (projectPath: string) =>
    runPlatformEffect(
      lookups.withPermits(1)(
        findProjectIconFile(projectPath).pipe(Effect.orElseSucceed(() => null)),
      ),
    )

  return ProjectIconSource.of({
    // Concurrent and repeated asks within the TTL share one lookup.
    findLocalIcon: (projectPath) =>
      Effect.promise(() =>
        missingIcons.has(projectPath)
          ? Promise.resolve(null)
          : localIcons.get(projectPath, () =>
              lookUp(projectPath).then((icon) => {
                // A missing icon moves to its own, larger cache and frees an image slot.
                if (icon === null) {
                  localIcons.delete(projectPath)
                  missingIcons.set(projectPath, true)
                }
                return icon
              }),
            ),
      ),
    readGitHubOwner: (projectPath) =>
      readProjectGitHubOwner(projectPath).pipe(Effect.provide(PlatformServicesLive)),
    readCachedAvatar: (owner) =>
      Effect.tryPromise(async () => {
        const text = await runPlatformEffect(fileTextIfPresent(avatarFile(owner)))
        if (text === undefined) return null
        const decoded = safeDecodeUnknown(cachedAvatarSchema, parseJsonUnknown(text))
        if (!decoded.success) return null
        const avatar: CachedProjectAvatar = decoded.data
        return avatar
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            logger.warn('A kept project avatar could not be read', {
              owner,
              reason: requestFailureMessage(error.cause),
            })
          }),
        ),
        Effect.orElseSucceed(() => null),
      ),
    writeCachedAvatar: (owner, avatar) =>
      Effect.promise(() => {
        const key = owner.toLowerCase()
        const inFlight = avatarWrites.get(key)
        if (inFlight !== undefined) return inFlight
        const write = runPlatformEffect(
          writeFileAtomically(avatarFile(owner), JSON.stringify(avatar), {}),
        )
          .catch((error: unknown) => {
            logger.warn('A project avatar could not be kept', {
              owner,
              reason: requestFailureMessage(error),
            })
          })
          .finally(() => avatarWrites.delete(key))
        avatarWrites.set(key, write)
        return write
      }),
    // One download per owner at a time, and its answer, failure included, is shared for a while.
    fetchAvatar: (owner) =>
      Effect.promise(() => avatarDownloads.get(owner.toLowerCase(), () => download(owner))),
  })
}

/** The window's project icon source: the project folder, GitHub, and a copy under user data. */
export const FilesystemProjectIconSourceLive = Layer.sync(ProjectIconSource, () =>
  makeFilesystemProjectIconSource({
    cacheDirectory: platformPath().join(appPaths.userData(), CACHE_FOLDER),
    fetchResource: (url, init) => fetch(url, init),
  }),
)
