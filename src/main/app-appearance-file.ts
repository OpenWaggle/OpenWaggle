/**
 * The Appearance the person chose (ADR 0105), kept beside the window's other start-up files so the
 * window process can draw it before Settings load: Settings come from the Session Host, which
 * answers after the window has opened. Only this process writes it, each time the Host's Settings
 * bring a choice it has not saved. A missing or damaged file reads as no choice.
 */
import { parseJsonUnknown, Schema, safeDecodeUnknown } from '@shared/schema'
import { appearanceChoiceSchema } from '@shared/schemas/appearance-preferences'
import type { AppearanceChoice } from '@shared/types/appearance-preferences'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { createLogger } from './logger'
import { platformPath, runPlatformEffect } from './platform/platform-services'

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
    logger.warn('Ignoring a malformed saved Appearance', { issues: decoded.issues })
  } catch (error) {
    logger.warn('Ignoring a saved Appearance that is not JSON', { error: String(error) })
  }
  return null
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

/** Saves `appearance`; a failure is logged, and the next start draws the previous choice first. */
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
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() =>
          logger.warn('The Appearance could not be saved', { error: error.message }),
        ),
      ),
    ),
  )
}
