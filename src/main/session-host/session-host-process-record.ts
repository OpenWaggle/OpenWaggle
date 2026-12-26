/**
 * The Session Host's process record (ADR 0109): its process id, when that process started and its
 * instance id, in a file beside the Host database. A Session Host restart kills a Host that did not
 * exit only when the live process has the recorded start time and the profile's ownership lock is
 * still held, because process ids are reused. The Host writes it once it owns the profile and
 * removes it on a clean exit.
 */
import { parseJsonUnknown, safeDecodeUnknown, Schema, SchemaCheck } from '@shared/schema'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { readProcessStartTime } from '../adapters/node-host/node-process-start-time'
import { fileTextIfPresent, writeFileAtomically } from '../adapters/platform-file-access'
import { describeError } from '../error-description'
import { createLogger } from '../logger'
import { runPlatformEffect } from '../platform/platform-services'

const logger = createLogger('session-host/process-record')

/** Only the person's own account reads it, like the rest of the Host state root. */
const RECORD_FILE_MODE = 0o600

const positiveIntegerSchema = Schema.Number.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.positive()),
)

const sessionHostProcessRecordSchema = Schema.Struct({
  processId: positiveIntegerSchema,
  /** Epoch ms, as `readProcessStartTime` reads it: `ps`'s elapsed time, to the second. */
  processStartedAt: Schema.Number,
  hostInstanceId: Schema.String,
})

export type SessionHostProcessRecord = typeof sessionHostProcessRecordSchema.Type

export function sessionHostProcessRecordPath(databasePath: string) {
  return `${databasePath}.process.json`
}

/** The record, or null when there is none or it cannot be read (logged). */
export async function readSessionHostProcessRecord(databasePath: string) {
  const file = sessionHostProcessRecordPath(databasePath)
  const text = await runPlatformEffect(fileTextIfPresent(file))
  if (text === undefined) return null
  let value: unknown
  try {
    value = parseJsonUnknown(text)
  } catch (error) {
    logger.warn('The Session Host process record is not JSON', { file, ...describeError(error) })
    return null
  }
  const decoded = safeDecodeUnknown(sessionHostProcessRecordSchema, value)
  if (!decoded.success) {
    logger.warn('The Session Host process record cannot be read', { file, issues: decoded.issues })
    return null
  }
  return decoded.data
}

/** Removes the record when it is still this Host's; a successor's record stays. */
async function removeOwnRecord(databasePath: string, hostInstanceId: string) {
  const record = await readSessionHostProcessRecord(databasePath)
  if (record?.hostInstanceId !== hostInstanceId) return
  await runPlatformEffect(
    FileSystem.FileSystem.use((fs) =>
      fs.remove(sessionHostProcessRecordPath(databasePath), { force: true }),
    ),
  )
}

/**
 * Writes this process's record now, in the background, and returns how to remove it on a clean
 * exit. A Host whose start time cannot be read writes none, so a restart cannot kill it; neither
 * failure stops the Host.
 */
export function recordSessionHostProcess(input: {
  readonly databasePath: string
  readonly hostInstanceId: string
}) {
  const written = runPlatformEffect(
    Effect.gen(function* () {
      const processStartedAt = yield* readProcessStartTime({
        platform: process.platform,
        pid: process.pid,
        now: Date.now,
      })
      if (processStartedAt === null) {
        logger.warn('The Session Host could not read its own start time; it writes no record')
        return false
      }
      const record: SessionHostProcessRecord = {
        processId: process.pid,
        processStartedAt,
        hostInstanceId: input.hostInstanceId,
      }
      yield* writeFileAtomically(
        sessionHostProcessRecordPath(input.databasePath),
        `${JSON.stringify(record)}\n`,
        { mode: RECORD_FILE_MODE, durable: true },
      )
      return true
    }),
  ).catch((error: unknown) => {
    logger.warn('The Session Host could not write its process record', describeError(error))
    return false
  })
  return {
    written,
    remove: async () => {
      if (!(await written)) return
      await removeOwnRecord(input.databasePath, input.hostInstanceId).catch((error: unknown) => {
        logger.warn('The Session Host could not remove its process record', describeError(error))
      })
    },
  }
}
