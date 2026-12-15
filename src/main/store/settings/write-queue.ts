import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { createLogger } from '../../logger'
import { isAppDatabaseClientIsolated } from '../../services/database-access-mode'
import { runStoreEffect } from '../store-runtime'
import type { SettingsPatchWrite } from './persistence-plan'

const logger = createLogger('settings')

let writeQueue: Promise<void> = Promise.resolve()

export function describeError(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Serializes one operation onto the store write queue. The queue always continues after a
 * rejection; the returned promise still rejects so the caller can handle its own failure.
 */
export function chainWriteQueue<T>(operation: () => Promise<T>) {
  const pending = writeQueue.then(operation)
  writeQueue = pending.then(
    () => undefined,
    () => undefined,
  )
  return pending
}

export function enqueueSettingsWrite<T>(operation: () => Promise<T>, description: string) {
  const pending = chainWriteQueue(operation)
  void pending.catch((error: unknown) => {
    logger.warn('Failed to write setting to SQLite', {
      setting: description,
      error: describeError(error),
    })
  })
  return pending
}

/** Resolves once every write queued so far has settled. Test and shutdown plumbing only. */
export function flushWriteQueue() {
  return writeQueue
}

/**
 * First-start defaults whose write has not committed. Every later write carries them in its own
 * transaction, so no setting is ever saved without them: saved settings with no access mode read as
 * an install from before Ask for Approval became the default (`withInitialAuthorizationMode`).
 */
let uncommittedInitialWrites: readonly SettingsPatchWrite[] = []

export function clearUncommittedInitialWrites() {
  uncommittedInitialWrites = []
}

/** Saves the first-start defaults, and keeps them pending for the next write if this one fails. */
export function writeInitialSettingsToDb(writes: readonly SettingsPatchWrite[]) {
  uncommittedInitialWrites = writes
  return writeStoredSettingsToDb([])
}

export async function writeStoredSettingsToDb(requested: readonly SettingsPatchWrite[]) {
  // The desktop window has no database (A-F5): the Session Host persists Settings, and this
  // process's cache follows its snapshot.
  if (isAppDatabaseClientIsolated()) return
  const initialWrites = uncommittedInitialWrites
  // Initial defaults go first, so a later value for the same key wins.
  const writes = [...initialWrites, ...requested]
  if (writes.length === 0) return
  await runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql.withTransaction(
        Effect.forEach(
          writes,
          (write) => sql`
            INSERT INTO settings_store (key, value_json, updated_at)
            VALUES (${write.key}, ${JSON.stringify(write.value)}, ${Date.now()})
            ON CONFLICT(key) DO UPDATE SET
              value_json = excluded.value_json,
              updated_at = excluded.updated_at
          `,
          { discard: true },
        ),
      )
    }),
  )
  if (uncommittedInitialWrites === initialWrites) uncommittedInitialWrites = []
}

export function queueStoredSettingWrite(key: string, value: unknown) {
  return enqueueSettingsWrite(() => writeStoredSettingsToDb([{ key, value }]), key)
}
