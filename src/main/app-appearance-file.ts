/**
 * The Appearance the person chose (ADR 0105), kept beside the window's other start-up files so the
 * window process can draw it before Settings load: Settings come from the Session Host, which
 * answers after the window has opened. Only this process writes it, each time the Host's Settings
 * bring a choice it has not saved. A missing or damaged file reads as no choice.
 */
import { TIME_UNIT } from '@shared/constants/time'
import { parseJsonUnknown, Schema, safeDecodeUnknown } from '@shared/schema'
import { appearanceChoiceSchema } from '@shared/schemas/appearance-preferences'
import {
  type AppearanceChoice,
  LEGACY_APPEARANCE_CHOICE,
} from '@shared/types/appearance-preferences'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import { legacySessionDatabasePath, sessionHostDatabasePath } from './boot/session-host-layout'
import { createLogger } from './logger'
import { platformPath, runPlatformEffect } from './platform/platform-services'
import { legacyDatabaseFileState } from './session-host/legacy-database-file'

const logger = createLogger('app-appearance')

const APPEARANCE_FILE_NAME = 'appearance.json'

const savedAppearanceSchema = Schema.Struct({ appearance: appearanceChoiceSchema })

export function appearanceFilePath(userDataDirectory: string) {
  return platformPath().join(userDataDirectory, APPEARANCE_FILE_NAME)
}

function decodeSavedAppearance(text: string) {
  try {
    const decoded = safeDecodeUnknown(savedAppearanceSchema, parseJsonUnknown(text))
    if (decoded.success) return decoded.data.appearance
  } catch {
    // Not JSON: the same as a malformed file.
  }
  logger.warn('Ignoring a damaged saved Appearance')
  return null
}

/** When this process started, in epoch milliseconds. */
function processStartedAt() {
  return Date.now() - process.uptime() * TIME_UNIT.MILLISECONDS_PER_SECOND
}

/**
 * Whether `file` exists and was made before `startedAtMs`. Node always gives a birth time: epoch 0
 * where the file system keeps none, which reads as made before. The `None` branch exists only
 * because `FileInfo` types the field as an `Option`.
 */
function madeBefore(fs: FileSystem.FileSystem, file: string, startedAtMs: number) {
  return fs.stat(file).pipe(
    Effect.map((info) =>
      Option.match(info.birthtime, {
        onNone: () => true,
        onSome: (created) => created.getTime() < startedAtMs,
      }),
    ),
    Effect.orElseSucceed(() => false),
  )
}

/**
 * The store from before the Host, when it holds data: an empty leftover holds nothing, as the boot
 * shim and the cutover judge it (`boot/legacy-database-file-state.ts`). One whose state cannot be
 * read counts as none, so the start follows the system.
 */
function legacyStoreWithData(userDataDirectory: string) {
  const legacy = legacySessionDatabasePath(userDataDirectory)
  return Effect.tryPromise(() => legacyDatabaseFileState(legacy)).pipe(
    Effect.map((state) => (state === 'present' ? [legacy] : [])),
    Effect.catch((error) =>
      Effect.sync(() => {
        logger.warn('The old desktop store could not be read', { error: error.message })
        return []
      }),
    ),
  )
}

/**
 * With no saved choice, the first start after the switch shipped of an install that existed
 * before it: that install was dark and keeps Dark (`initial-appearance.ts`), so its window opens
 * dark rather than in a light system's colours. Its Session Host database, or the desktop store
 * from before the Host (which the first Host start copies and moves aside) when it holds data, was
 * made before this process started; a new install's is made by the Host this start launched, or does not exist yet.
 */
export function existingInstallAppearance(
  userDataDirectory: string,
  processStartedAtMs = processStartedAt(),
) {
  const read = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const databases = [
      sessionHostDatabasePath(userDataDirectory),
      ...(yield* legacyStoreWithData(userDataDirectory)),
    ]
    const made = yield* Effect.forEach(
      databases,
      (database) => madeBefore(fs, database, processStartedAtMs),
      { concurrency: 'unbounded' },
    )
    return made.includes(true) ? LEGACY_APPEARANCE_CHOICE : null
  })
  return runPlatformEffect(read)
}

/** The saved choice, or `null` when there is none to read. */
export function readSavedAppearance(userDataDirectory: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      return yield* fs.readFileString(appearanceFilePath(userDataDirectory), 'utf8')
    }).pipe(
      Effect.map(decodeSavedAppearance),
      Effect.catch((error) =>
        Effect.sync(() => {
          if (error.reason._tag !== 'NotFound') {
            logger.warn('The saved Appearance could not be read', { error: error.message })
          }
          return null
        }),
      ),
    ),
  )
}

/**
 * Saves `appearance`, answering whether it did. A failure is logged, and the next start draws the
 * previous choice first.
 */
export function saveAppearance(userDataDirectory: string, appearance: AppearanceChoice) {
  const file = appearanceFilePath(userDataDirectory)
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const temporary = `${file}.${globalThis.crypto.randomUUID()}.tmp`
      yield* fs.writeFileString(temporary, `${JSON.stringify({ appearance })}\n`).pipe(
        // A rename never leaves a half-written file for the next start to read.
        Effect.andThen(fs.rename(temporary, file)),
        Effect.tapError(() => Effect.ignore(fs.remove(temporary, { force: true }))),
      )
      return true
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          logger.warn('The Appearance could not be saved', { error: error.message })
          return false
        }),
      ),
    ),
  )
}
