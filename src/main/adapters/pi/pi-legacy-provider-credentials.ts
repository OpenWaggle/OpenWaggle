import { getAgentDir } from '@earendil-works/pi-coding-agent'
import { parseJsonUnknown } from '@shared/schema'
import type { JsonObject, JsonValue } from '@shared/types/json'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import { createLogger } from '../../logger'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { orWhenNotFound } from './pi-file-info'
import { renameLegacyProviderCredentials } from './pi-provider-renames'
import { fileModifiedMs } from '../../platform/platform-file-errors'

const logger = createLogger('pi-legacy-provider-credentials')

const AUTH_FILE_NAME = 'auth.json'
const OWNER_ONLY_FILE_MODE = 0o600
const LOCK_ATTEMPTS = 20
const LOCK_RETRY_MS = 50
/** proper-lockfile's default stale age, which Pi's auth storage uses for the same lock. */
const STALE_LOCK_MS = 10_000
const JSON_INDENT_SPACES = 2

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Takes Pi's `auth.json` lock: the same `<file>.lock` directory proper-lockfile creates. */
function acquireAuthLock(lockPath: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    for (let attempt = 0; attempt < LOCK_ATTEMPTS; attempt += 1) {
      const taken = yield* fs.makeDirectory(lockPath).pipe(
        Effect.as(true),
        Effect.catchIf(
          (error) => error.reason._tag === 'AlreadyExists',
          () => Effect.succeed(false),
        ),
      )
      if (taken) return true
      const lockStat = yield* Effect.option(fs.stat(lockPath))
      if (Option.isSome(lockStat) && Date.now() - fileModifiedMs(lockStat.value) > STALE_LOCK_MS) {
        yield* Effect.ignore(fs.remove(lockPath))
        continue
      }
      yield* Effect.sleep(LOCK_RETRY_MS)
    }
    return false
  })
}

function readCredentials(authPath: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const content = yield* orWhenNotFound(fs.readFileString(authPath), () => '')
    if (content.trim().length === 0) return undefined
    const parsed: unknown = parseJsonUnknown(content)
    if (!isJsonObject(parsed)) {
      logger.warn('Leaving Pi credentials that are not a JSON object unchanged')
      return undefined
    }
    return parsed
  })
}

/**
 * Writes in place under the lock, as Pi's auth storage does: a symlinked `auth.json` stays a link
 * and its target is written, and the file keeps its mode and ACLs (the mode applies only if the
 * file was deleted meanwhile).
 */
function writeCredentials(authPath: string, credentials: Record<string, JsonValue>) {
  return FileSystem.FileSystem.use((fs) =>
    fs.writeFileString(authPath, JSON.stringify(credentials, null, JSON_INDENT_SPACES), {
      mode: OWNER_ONLY_FILE_MODE,
    }),
  )
}

/**
 * Copies each credential stored under a provider id Pi renamed to the new id in Pi's `auth.json`
 * (Pi 1.0.3 renamed `azure-openai-responses` to `azure` without migrating it), so an Azure login
 * keeps working. The old entry stays for a standalone Pi older than the rename. Returns whether
 * the file changed. Safe to run on every Host start: a copied credential is never copied again.
 */
export function migrateLegacyProviderCredentials(
  authPath = platformPath().join(getAgentDir(), AUTH_FILE_NAME),
) {
  return runPlatformEffect(migrateCredentials(authPath))
}

function migrateCredentials(authPath: string) {
  return Effect.gen(function* () {
    const current = yield* readCredentials(authPath)
    if (!current || renameLegacyProviderCredentials(current) === current) return false
    // Pi locks with proper-lockfile and `realpath: false`: beside the path, even when it is a link.
    const lockPath = `${platformPath().resolve(authPath)}.lock`
    if (!(yield* acquireAuthLock(lockPath))) {
      logger.warn(
        'Pi credentials are locked; the provider rename will retry at the next Host start',
      )
      return false
    }
    const releaseLock = FileSystem.FileSystem.use((fs) => Effect.ignore(fs.remove(lockPath)))
    return yield* Effect.gen(function* () {
      const locked = yield* readCredentials(authPath)
      if (!locked) return false
      const renamed = renameLegacyProviderCredentials(locked)
      if (renamed === locked) return false
      yield* writeCredentials(authPath, renamed)
      logger.info('Copied stored credentials to renamed Pi providers')
      return true
    }).pipe(Effect.ensuring(releaseLock))
  })
}

/** The Host-start form of {@link migrateLegacyProviderCredentials}: a failure is logged, never fatal. */
export const migrateLegacyProviderCredentialsOnHostStart = Effect.tryPromise(() =>
  migrateLegacyProviderCredentials(),
).pipe(
  Effect.asVoid,
  Effect.catch((error) =>
    Effect.sync(() => {
      logger.warn(
        'Legacy provider credential migration failed; it will retry at the next Host start',
        {
          error: error.cause instanceof Error ? error.cause.message : String(error.cause),
        },
      )
    }),
  ),
)
