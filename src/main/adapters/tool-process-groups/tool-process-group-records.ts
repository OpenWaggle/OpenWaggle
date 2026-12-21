/**
 * The process groups the agent's shell tools are running, one small JSON file each in the Session
 * Host's state folder (`session-host/tool-process-groups/`). A group's file is written once its
 * shell has started and removed when the tool call ends, so the files left in the folder are the
 * groups of a Host that died mid-call, which the next Host reaps (`tool-process-group-reaper.ts`).
 */
import { parseJsonUnknown, safeDecodeUnknown, Schema } from '@shared/schema'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import type { PlatformError } from 'effect/PlatformError'
import { sessionHostStateRoot } from '../../boot/session-host-layout'

const TOOL_PROCESS_GROUPS_DIRECTORY = 'tool-process-groups'
const RECORD_SUFFIX = '.json'
const FILE_VERSION = 1
/** Ids 0 and 1 are never a tool's group: `kill(-0)` signals the caller's group, `kill(-1)` all. */
const LOWEST_TOOL_GROUP_ID = 2

const recordSchema = Schema.Struct({
  version: Schema.Literal(FILE_VERSION),
  /** The group id, which is the id of the shell that leads it. */
  pgid: Schema.Finite,
  /** When the shell had started, in epoch ms: a live process with this id must have started then. */
  recordedAt: Schema.Finite,
  /** The Host that started it, for the log. */
  hostPid: Schema.Finite,
})

export type ToolProcessGroupRecord = Omit<typeof recordSchema.Type, 'version'>

/** A record file and what it holds; null when it could not be read as a record. */
export interface ToolProcessGroupRecordFile {
  readonly file: string
  readonly record: ToolProcessGroupRecord | null
}

/** The profile's folder of records, in the Host's state root. */
export function toolProcessGroupsDirectory(userDataRoot: string, path: Path.Path) {
  return path.join(sessionHostStateRoot(userDataRoot), TOOL_PROCESS_GROUPS_DIRECTORY)
}

/** Whether `pgid` names a group a tool could lead: an integer above 1. */
export function isToolProcessGroupId(pgid: number) {
  return Number.isSafeInteger(pgid) && pgid >= LOWEST_TOOL_GROUP_ID
}

export function parseToolProcessGroupRecord(text: string) {
  let value: unknown
  try {
    value = parseJsonUnknown(text)
  } catch {
    return null
  }
  const decoded = safeDecodeUnknown(recordSchema, value)
  if (!decoded.success || !isToolProcessGroupId(decoded.data.pgid)) return null
  const { pgid, recordedAt, hostPid } = decoded.data
  const record: ToolProcessGroupRecord = { pgid, recordedAt, hostPid }
  return record
}

const ignoreMissing = (error: PlatformError) =>
  error.reason._tag === 'NotFound' ? Effect.void : Effect.fail(error)

/** Writes `record` in a file of its own in `directory`; answers the file. */
export const writeToolProcessGroupRecord = (directory: string, record: ToolProcessGroupRecord) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    yield* fs.makeDirectory(directory, { recursive: true })
    // A group id is unique only among live groups: the file name adds an id of its own.
    const file = path.join(
      directory,
      `${String(record.pgid)}-${globalThis.crypto.randomUUID()}${RECORD_SUFFIX}`,
    )
    yield* fs.writeFileString(file, JSON.stringify({ version: FILE_VERSION, ...record }))
    return file
  })

export const removeToolProcessGroupRecord = (file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    yield* fs.remove(file).pipe(Effect.catch(ignoreMissing))
  })

/** Every record file in `directory`; none when it does not exist. */
export const listToolProcessGroupRecords = (directory: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const names = yield* fs
      .readDirectory(directory)
      .pipe(
        Effect.catch((error) =>
          error.reason._tag === 'NotFound' ? Effect.succeed([]) : Effect.fail(error),
        ),
      )
    const files = names
      .filter((name) => name.endsWith(RECORD_SUFFIX))
      .map((name) => path.join(directory, name))
    return yield* Effect.forEach(files, (file) =>
      fs.readFileString(file).pipe(
        Effect.map((text) => ({ file, record: parseToolProcessGroupRecord(text) })),
        Effect.catch((error) =>
          error.reason._tag === 'NotFound' ? Effect.succeed(null) : Effect.fail(error),
        ),
      ),
    ).pipe(
      Effect.map((entries) =>
        entries.filter((entry): entry is ToolProcessGroupRecordFile => entry !== null),
      ),
    )
  })
