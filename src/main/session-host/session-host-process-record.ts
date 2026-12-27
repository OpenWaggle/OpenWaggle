/**
 * The Session Host's process record (ADR 0109): its process id, when that process started and its
 * instance id, in a file beside the Host database. A Session Host restart kills a Host that did not
 * exit only when the live process has the recorded start time and the profile's ownership lock is
 * still held, because process ids are reused. The Host writes it once it owns the profile and
 * removes it on a clean exit.
 */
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

/** `session-host-restart-client.ts` decodes one it reads. */
export interface SessionHostProcessRecord {
  readonly processId: number
  /** Epoch ms, as `readProcessStartTime` reads it: `ps`'s elapsed time, to the second. */
  readonly processStartedAt: number
  readonly hostInstanceId: string
}

export function sessionHostProcessRecordPath(databasePath: string) {
  return `${databasePath}.process.json`
}

/**
 * Removes the record when it is still this Host's; a successor's record stays. Naming this Host's
 * unique instance id is enough to tell, so the Host's bundle holds no record reader.
 */
async function removeOwnRecord(databasePath: string, hostInstanceId: string) {
  const file = sessionHostProcessRecordPath(databasePath)
  await runPlatformEffect(
    Effect.gen(function* () {
      const text = yield* fileTextIfPresent(file)
      if (!text?.includes(hostInstanceId)) return
      const fs = yield* FileSystem.FileSystem
      yield* fs.remove(file, { force: true })
    }),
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
