import { parseJsonUnknown, Schema, safeDecodeUnknown, SchemaCheck } from '@shared/schema'
import { Layer } from 'effect'
import * as Effect from 'effect/Effect'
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
import { findProjectIconFile } from './project-icon-files'
import { readProjectGitHubOwner } from './project-git-origin'

const logger = createLogger('project-icon')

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
}

export function makeFilesystemProjectIconSource(options: FilesystemProjectIconSourceOptions) {
  const avatarFile = (owner: string) =>
    platformPath().join(options.cacheDirectory, AVATAR_CACHE_FOLDER, `${owner.toLowerCase()}.json`)

  return ProjectIconSource.of({
    findLocalIcon: (projectPath) =>
      findProjectIconFile(projectPath).pipe(
        Effect.provide(PlatformServicesLive),
        Effect.orElseSucceed(() => null),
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
      Effect.tryPromise(() =>
        runPlatformEffect(writeFileAtomically(avatarFile(owner), JSON.stringify(avatar), {})),
      ).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            logger.warn('A project avatar could not be kept', {
              owner,
              reason: requestFailureMessage(error.cause),
            })
          }),
        ),
        Effect.orElseSucceed(() => undefined),
      ),
    fetchAvatar: (owner) =>
      Effect.tryPromise(() => fetchGitHubAvatar(owner, options.fetchResource)).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            logger.info('A project avatar could not be downloaded', {
              owner,
              reason: requestFailureMessage(error.cause),
            })
          }),
        ),
        Effect.orElseSucceed(() => null),
      ),
  })
}

/** The window's project icon source: the project folder, GitHub, and a copy under user data. */
export const FilesystemProjectIconSourceLive = Layer.sync(ProjectIconSource, () =>
  makeFilesystemProjectIconSource({
    cacheDirectory: platformPath().join(appPaths.userData(), CACHE_FOLDER),
    fetchResource: (url, init) => fetch(url, init),
  }),
)
