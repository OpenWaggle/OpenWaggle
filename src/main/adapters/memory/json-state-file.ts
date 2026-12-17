/**
 * One small JSON file of Memory's own state in the Session Host's state folder, never in a notes
 * folder, which the person may choose and share (#622). Writes are atomic (a temporary file, then
 * a rename) and run one at a time, so a read-change-write never overlaps another. A file that
 * cannot be decoded reads as empty, with a warning: it only ever holds what Memory can lose.
 */
import { randomUUID } from 'node:crypto'
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import { parseJsonUnknown, type Schema, safeDecodeUnknown } from '@shared/schema'
import { isEnoent } from '@shared/utils/node-error'
import * as Effect from 'effect/Effect'
import { createLogger } from '../../logger'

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
    raw = await readFile(options.file, 'utf8')
  } catch (error) {
    if (isEnoent(error)) return options.empty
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

async function writeValue(file: string, value: unknown) {
  await mkdir(path.dirname(file), { recursive: true })
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    const handle = await open(temporary, 'w')
    try {
      await handle.writeFile(`${JSON.stringify(value)}\n`, 'utf8')
      await handle.sync()
    } finally {
      await handle.close()
    }
    await rename(temporary, file)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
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
            await writeValue(options.file, update(await readValue(options)))
          }),
        catch: asError,
      }),
  }
}
