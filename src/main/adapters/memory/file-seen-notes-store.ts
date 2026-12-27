/**
 * What each Session was shown of its notes (#622 decision 3), one small JSON file per Session in
 * Memory's folder under user data. Writes are atomic, and one Session's changes run in order.
 */
import { safeDecodeUnknown, Schema } from '@shared/schema'
import * as Effect from 'effect/Effect'
import { NoteId } from '../../domain/memory/note'
import { createLogger } from '../../logger'
import type { SeenNotesRecord, SeenNotesStoreShape } from '../../ports/seen-notes-store'
import { isNotFound, withFileSystem } from '../../platform/platform-file-errors'
import { platformPath } from '../../platform/platform-services'
import { readFileText } from '../platform-file-access'
import { parseJsonOrUndefined, writeJsonStateFile } from './json-state-file'

const logger = createLogger('memory')

const FILE_VERSION = 1
const FILE_EXTENSION = '.json'
const SAFE_SESSION_ID = /^[A-Za-z0-9_-]+$/

const seenNotesFileSchema = Schema.Struct({
  version: Schema.Literal(FILE_VERSION),
  revision: Schema.Number,
  notes: Schema.Array(
    Schema.Struct({
      scope: Schema.Union([
        Schema.Struct({ kind: Schema.Literal('personal') }),
        Schema.Struct({ kind: Schema.Literal('project'), projectPath: Schema.String }),
      ]),
      id: Schema.String,
      text: Schema.String,
      details: Schema.optionalKey(Schema.String),
    }),
  ),
})

/** A Session ID as a file name; one with other characters is encoded, so it cannot leave the folder. */
function fileOf(folder: string, sessionId: string) {
  const name = SAFE_SESSION_ID.test(sessionId) ? sessionId : `~${encodeURIComponent(sessionId)}`
  return platformPath().join(folder, `${name}${FILE_EXTENSION}`)
}

async function readRecord(file: string) {
  let raw: string
  try {
    raw = await readFileText(file)
  } catch (error) {
    if (isNotFound(error)) return undefined
    throw error
  }
  // Text that is not JSON (a write cut short, a hand edit) is unreadable like any wrong shape, so
  // the next update writes the file again instead of failing on it forever.
  const decoded = safeDecodeUnknown(seenNotesFileSchema, parseJsonOrUndefined(raw))
  if (!decoded.success) {
    // The Session then counts as one that was shown no notes: its next Run lists every note.
    logger.warn('Ignored an unreadable record of the notes a Session was shown', {
      file,
      issues: decoded.issues,
    })
    return undefined
  }
  const record: SeenNotesRecord = {
    revision: decoded.data.revision,
    notes: decoded.data.notes.map((note) => ({ ...note, id: NoteId(note.id) })),
  }
  return record
}

function writeRecord(file: string, record: SeenNotesRecord) {
  return writeJsonStateFile(file, { version: FILE_VERSION, ...record })
}

function asError(error: unknown) {
  return error instanceof Error ? error : new Error(String(error))
}

export function createFileSeenNotesStore(folder: string) {
  // The last task queued for each Session, so a read-change-write never overlaps another.
  const queues = new Map<string, Promise<unknown>>()

  function enqueue<Result>(sessionId: string, task: () => Promise<Result>) {
    const previous = queues.get(sessionId) ?? Promise.resolve()
    const next = previous.then(task, task)
    const settled = next.then(
      () => undefined,
      () => undefined,
    )
    queues.set(sessionId, settled)
    void settled.then(() => {
      if (queues.get(sessionId) === settled) queues.delete(sessionId)
    })
    return next
  }

  const store: SeenNotesStoreShape = {
    // Queued too, so a read sees every change asked for before it.
    read: (sessionId) =>
      Effect.tryPromise({
        try: () => enqueue(sessionId, () => readRecord(fileOf(folder, sessionId))),
        catch: asError,
      }),
    update: (sessionId, change) =>
      Effect.tryPromise({
        try: () =>
          enqueue(sessionId, async () => {
            const file = fileOf(folder, sessionId)
            const record = change(await readRecord(file))
            await writeRecord(file, record)
            return record
          }),
        catch: asError,
      }),
    remove: (sessionId) =>
      Effect.tryPromise({
        try: () =>
          enqueue(sessionId, () =>
            withFileSystem((fs) => fs.remove(fileOf(folder, sessionId), { force: true })),
          ),
        catch: asError,
      }),
  }
  return store
}
