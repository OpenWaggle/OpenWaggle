import { isUpdateChannel, type UpdateChannel } from '@shared/types/update-channel'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { runPlatformEffect } from './platform/platform-services'
import { isNotFound } from './platform/platform-file-errors'

export const INSTALLER_UPDATE_CHANNEL_INTENT_FILENAME = 'install-update-channel'

/** The intent file's channel text, or null when there is none. */
function readIntent(intentPath: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    return yield* fs.readFileString(intentPath, 'utf8').pipe(
      Effect.map((text) => text.trim()),
      Effect.catchIf(isNotFound, () => Effect.succeed(null)),
    )
  })
}

export function applyInstallerUpdateChannelIntent(
  userDataRoot: string,
  persist: (channel: UpdateChannel) => Promise<void>,
) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const intentPath = path.join(userDataRoot, INSTALLER_UPDATE_CHANNEL_INTENT_FILENAME)
      const raw = yield* readIntent(intentPath)
      if (raw === null) return null

      if (!isUpdateChannel(raw)) {
        yield* fs.remove(intentPath, { force: true })
        return null
      }

      yield* Effect.tryPromise({ try: () => persist(raw), catch: (error) => error })
      if ((yield* readIntent(intentPath)) === raw) yield* fs.remove(intentPath, { force: true })
      return raw
    }),
  )
}
