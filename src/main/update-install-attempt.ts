import { parseJsonUnknown, Schema, safeDecodeUnknown, SchemaCheck } from '@shared/schema'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import type { PlatformError } from 'effect/PlatformError'
import { homeDirectory } from './adapters/platform/platform-info'
import { describeError } from './error-description'
import { createLogger } from './logger'
import { platformPath, runPlatformEffect } from './platform/platform-services'
import { isNotFound } from './platform/platform-file-errors'

/**
 * A record of the last Restart to update, kept across the restart so the next launch can tell
 * whether the update installed. macOS Squirrel and the Windows installer run after the app has
 * quit, so a failed install is otherwise silent: the old version simply starts again.
 */
const updateInstallAttemptSchema = Schema.Struct({
  fromVersion: Schema.String,
  toVersion: Schema.String,
  /** Epoch milliseconds. */
  attemptedAt: Schema.Number.pipe(Schema.check(SchemaCheck.finite())),
})

export type UpdateInstallAttempt = Schema.Schema.Type<typeof updateInstallAttemptSchema>

export type UpdateInstallOutcome =
  | { readonly type: 'installed'; readonly version: string }
  | { readonly type: 'failed'; readonly version: string; readonly message: string }

const ATTEMPT_FILE_NAME = 'update-install-attempt.json'
/** Squirrel.Mac keeps its log in a cache directory named after the app's bundle identifier. */
function shipItLogPath(bundleIdentifier: string) {
  return platformPath().join(
    homeDirectory(),
    'Library',
    'Caches',
    `${bundleIdentifier}.ShipIt`,
    'ShipIt_stderr.log',
  )
}
// ShipIt logs local wall-clock time; allow for clock rounding between the two processes.
const SHIPIT_LOG_SLOP_MS = 5_000
const SHIPIT_LOG_TAIL_BYTES = 64 * 1024
const SHIPIT_LINE =
  /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})\.(\d{3}) ShipIt\[[^\]]*\] (.*)$/
const SHIPIT_APP_RUNNING = 'Aborting update attempt because there are'

const logger = createLogger('update-install-attempt')

/** `effect`'s value, or null when it fails; a failure other than a missing file is logged. */
function orNullWhenUnreadable<A, R>(
  effect: Effect.Effect<A, PlatformError, R>,
  description: string,
) {
  return effect.pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        if (!isNotFound(error)) {
          logger.warn(`Could not read ${description}`, describeError(error))
        }
        return null
      }),
    ),
  )
}

function attemptPath(userDataDirectory: string) {
  return platformPath().join(userDataDirectory, ATTEMPT_FILE_NAME)
}

function parseAttempt(text: string) {
  let value: unknown
  try {
    value = parseJsonUnknown(text)
  } catch (error) {
    logger.warn('Ignoring an unreadable update install attempt', describeError(error))
    return null
  }
  const decoded = safeDecodeUnknown(updateInstallAttemptSchema, value)
  if (decoded.success) return decoded.data
  logger.warn('Ignoring an invalid update install attempt', { issues: decoded.issues })
  return null
}

export async function recordUpdateInstallAttempt(
  userDataDirectory: string,
  attempt: UpdateInstallAttempt,
) {
  await runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      yield* fs.writeFileString(attemptPath(userDataDirectory), `${JSON.stringify(attempt)}\n`)
    }).pipe(
      Effect.catch((error) =>
        // Only the explanation after a failed install depends on it; never block the install.
        Effect.sync(() =>
          logger.warn('Could not record the update install attempt', describeError(error)),
        ),
      ),
    ),
  )
}

/** Reads and removes the last attempt, so each one is reported once. */
export async function takeUpdateInstallAttempt(userDataDirectory: string) {
  const file = attemptPath(userDataDirectory)
  const text = await runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const contents = yield* orNullWhenUnreadable(
        fs.readFileString(file, 'utf8'),
        'the update install attempt',
      )
      if (contents === null) return null
      yield* fs
        .remove(file, { force: true })
        .pipe(
          Effect.catch((error) =>
            Effect.sync(() =>
              logger.warn('Could not remove the update install attempt', describeError(error)),
            ),
          ),
        )
      return contents
    }),
  )
  if (text === null) return null
  return parseAttempt(text)
}

/** Whether ShipIt refused the install after `since` because the app was still running. */
export function shipItRefusedWhileRunning(log: string, since: number) {
  for (const line of log.split('\n')) {
    const match = SHIPIT_LINE.exec(line)
    if (!match) continue
    const [, year, month, day, hour, minute, second, millisecond, message] = match
    const loggedAt = new Date(
      Number(year),
      Number(month) - 1,
      Number(day),
      Number(hour),
      Number(minute),
      Number(second),
      Number(millisecond),
    ).getTime()
    if (loggedAt + SHIPIT_LOG_SLOP_MS < since) continue
    if (message?.startsWith(SHIPIT_APP_RUNNING)) return true
  }
  return false
}

export function updateInstallOutcome(input: {
  readonly attempt: UpdateInstallAttempt
  readonly currentVersion: string
  readonly shipItLog: string | null
}) {
  const { attempt } = input
  if (input.currentVersion !== attempt.fromVersion) {
    return { type: 'installed', version: input.currentVersion } satisfies UpdateInstallOutcome
  }
  const stillRunning =
    input.shipItLog !== null && shipItRefusedWhileRunning(input.shipItLog, attempt.attemptedAt)
  return {
    type: 'failed',
    version: attempt.toVersion,
    message: stillRunning
      ? `Version ${attempt.toVersion} did not install because OpenWaggle was still running (reopened too soon, or an openwaggle command such as mcp serve). Close any openwaggle command, choose Restart to update, and wait for it to reopen.`
      : `Version ${attempt.toVersion} did not finish installing. Restart to update to try again.`,
  } satisfies UpdateInstallOutcome
}

/** The end of ShipIt's log, which only ever grows; the last attempt is at the end. */
function readShipItLogTail(bundleIdentifier: string) {
  if (process.platform !== 'darwin') return Promise.resolve(null)
  const tail = Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const file = yield* fs.open(shipItLogPath(bundleIdentifier), { flag: 'r' })
      const size = Number((yield* file.stat).size)
      const length = Math.min(size, SHIPIT_LOG_TAIL_BYTES)
      const buffer = new Uint8Array(length)
      const bytesRead = yield* file.read(buffer, { position: BigInt(size - length) })
      return new TextDecoder().decode(buffer.subarray(0, bytesRead))
    }),
  )
  return runPlatformEffect(orNullWhenUnreadable(tail, 'the macOS updater log'))
}

/** Reports whether the last Restart to update installed; `null` when there was none. */
export async function settleUpdateInstallAttempt(input: {
  readonly userDataDirectory: string
  readonly currentVersion: string
  readonly bundleIdentifier: string
}) {
  const attempt = await takeUpdateInstallAttempt(input.userDataDirectory)
  if (!attempt) return null
  const outcome = updateInstallOutcome({
    attempt,
    currentVersion: input.currentVersion,
    shipItLog: await readShipItLogTail(input.bundleIdentifier),
  })
  if (outcome.type === 'installed') {
    logger.info('Update installed', { from: attempt.fromVersion, to: outcome.version })
  } else {
    logger.warn('Update did not install', {
      from: attempt.fromVersion,
      to: attempt.toVersion,
      reason: outcome.message,
    })
  }
  return outcome
}
