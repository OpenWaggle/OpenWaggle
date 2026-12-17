/**
 * One small JSON file of Memory's own state in the Session Host's state folder, never in a notes
 * folder, which the person may choose and share (#622). Writes are atomic (a temporary file, then
 * a rename) and run one at a time, so a read-change-write never overlaps another. A file that
 * cannot be decoded reads as empty, with a warning: it only ever holds what Memory can lose.
 */
import { parseJsonUnknown, type Schema, safeDecodeUnknown } from '@shared/schema'
import * as Effect from 'effect/Effect'
import { createLogger } from '../../logger'
import { isNotFound } from '../../platform/platform-file-errors'
import { runPlatformEffect } from '../../platform/platform-services'
import { readFileText, writeFileAtomically } from '../platform-file-access'

const logger = createLogger('memory')

interface JsonStateFileOptions<Value> {
  readonly file: string
  readonly schema: Schema.Codec<Value>
  readonly empty: Value
  /** What the warning says when the file cannot be decoded. */
  readonly unreadable: string
}

function asError(error: unknown) {
  return error instanceof Error ? error : new Error(String(error))
}

async function readValue<Value>(options: JsonStateFileOptions<Value>) {
  let raw: string
  try {
    raw = await readFileText(options.file)
  } catch (error) {
    if (isNotFound(error)) return options.empty
    throw error
  }
  const decoded = safeDecodeUnknown(options.schema, parseJsonOrUndefined(raw))
  if (!decoded.success) {
    logger.warn(options.unreadable, { file: options.file, issues: decoded.issues })
    return options.empty
  }
  return decoded.data
}

/** The file's JSON, or undefined when it is not JSON, which then fails to decode like any shape. */
export function parseJsonOrUndefined(raw: string) {
  try {
    return parseJsonUnknown(raw)
  } catch {
    return undefined
  }
}

/** Writes the file through a temporary one beside it, synced, then renamed into place. */
export function writeJsonStateFile(file: string, value: unknown) {
  return runPlatformEffect(
    writeFileAtomically(file, `${JSON.stringify(value)}\n`, { durable: true }),
  )
}

export function createJsonStateFile<Value>(options: JsonStateFileOptions<Value>) {
  // The last task queued, so a read-change-write never overlaps another.
  let queue: Promise<unknown> = Promise.resolve()

  function enqueue<Result>(task: () => Promise<Result>) {
    const next = queue.then(task, task)
    queue = next.catch(() => undefined)
    return next
  }

  return {
    read: () => Effect.tryPromise({ try: () => enqueue(() => readValue(options)), catch: asError }),
    change: (update: (current: Value) => Value) =>
      Effect.tryPromise({
        try: () =>
          enqueue(async () => {
            await writeJsonStateFile(options.file, update(await readValue(options)))
          }),
        catch: asError,
      }),
  }
}
