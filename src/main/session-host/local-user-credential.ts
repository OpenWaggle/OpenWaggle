import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { isPlatformError, type PlatformError } from 'effect/PlatformError'
import { constantTimeEqual } from '../adapters/platform/hashing'
import { randomToken } from '../adapters/platform/random'
import { runPlatformEffect } from '../platform/platform-services'
import { isNotFound } from '../platform/platform-file-errors'

const CREDENTIAL_BYTES = 32
const BASE64URL_CREDENTIAL_PATTERN = /^[A-Za-z0-9_-]{43}$/
const OWNER_FILE_MODE = 0o600

function hasReason(error: unknown, reason: PlatformError['reason']['_tag']) {
  return isPlatformError(error) && error.reason._tag === reason
}

function removeTemporaryCredential(temporaryPath: string, operationError: unknown) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    yield* fs.remove(temporaryPath).pipe(
      Effect.catch((cleanupError) => {
        if (isNotFound(cleanupError)) return Effect.void
        const failure: AggregateError | PlatformError =
          operationError === undefined
            ? cleanupError
            : new AggregateError(
                [operationError, cleanupError],
                'Local Session credential installation and temporary-file cleanup both failed.',
                { cause: cleanupError },
              )
        return Effect.fail(failure)
      }),
    )
  })
}

function decodeCredential(value: string) {
  const trimmed = value.trim()
  if (!BASE64URL_CREDENTIAL_PATTERN.test(trimmed)) {
    throw new Error('Local Session credential has an invalid encoding.')
  }
  const decoded = Buffer.from(trimmed, 'base64url')
  if (decoded.byteLength !== CREDENTIAL_BYTES) {
    throw new Error('Local Session credential has an invalid length.')
  }
  return decoded
}

export function credentialsMatch(expected: string, received: string) {
  try {
    return constantTimeEqual(decodeCredential(expected), decodeCredential(received))
  } catch {
    return false
  }
}

/** Reads a credential already in place, made owner-only; fails when its content is not one. */
function readInstalledCredential(credentialPath: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const installed = yield* fs.readFileString(credentialPath, 'utf8')
    yield* Effect.try({
      try: () => decodeCredential(installed),
      catch: (error) => (error instanceof Error ? error : new Error(String(error))),
    })
    yield* fs.chmod(credentialPath, OWNER_FILE_MODE)
    return installed.trim()
  })
}

/**
 * Writes a new credential to a temporary file and links it into place, so a concurrent start
 * either installs its own or reads the one that won; the temporary link is always removed.
 */
function installCredential(credentialPath: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const credential = randomToken(CREDENTIAL_BYTES)
    const temporaryPath = path.join(
      path.dirname(credentialPath),
      `.${path.basename(credentialPath)}.${globalThis.crypto.randomUUID()}.tmp`,
    )
    yield* fs.writeFileString(temporaryPath, `${credential}\n`, {
      mode: OWNER_FILE_MODE,
      flag: 'wx',
    })
    const install = fs.link(temporaryPath, credentialPath).pipe(
      Effect.andThen(fs.chmod(credentialPath, OWNER_FILE_MODE)),
      Effect.as(credential),
      Effect.catchIf(
        (error) => hasReason(error, 'AlreadyExists'),
        () => readInstalledCredential(credentialPath),
      ),
    )
    return yield* install.pipe(
      Effect.catch((error: unknown) =>
        removeTemporaryCredential(temporaryPath, error).pipe(Effect.andThen(Effect.fail(error))),
      ),
      Effect.tap(() => removeTemporaryCredential(temporaryPath, undefined)),
    )
  })
}

export function ensureLocalUserCredential(credentialPath: string) {
  return runPlatformEffect(
    readInstalledCredential(credentialPath).pipe(
      Effect.catchIf(
        (error) => hasReason(error, 'NotFound'),
        () => installCredential(credentialPath),
      ),
    ),
  )
}
