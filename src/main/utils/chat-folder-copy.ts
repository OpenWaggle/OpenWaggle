import { BYTES_PER_KIBIBYTE } from '@shared/constants/resource-limits'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import { sha256Hasher } from '../adapters/platform/hashing'
import { isAlreadyExists } from '../platform/platform-file-errors'
import { platformPath, runPlatformEffect } from '../platform/platform-services'

/** How many names a copy tries, its own and then numbered ones, before it gives up. */
const MAX_COPY_NAME_ATTEMPTS = 1000
const UNNAMED_COPY = 'attachment'
/** A copy is its owner's alone, whatever the original allowed: other local users read none. */
const PRIVATE_COPY_MODE = 0o600
/** What Windows refuses in a file name, and control characters everywhere. */
const NON_PORTABLE_NAME_CHARACTERS = /[<>:"/\\|?*\p{Cc}]/gu
/** Chunk size for streaming large copy-only files without buffering them in memory. */
const STREAM_COPY_CHUNK_BYTES = BYTES_PER_KIBIBYTE * BYTES_PER_KIBIBYTE

function copyName(name: string) {
  const portable = platformPath()
    .basename(name)
    .replaceAll(NON_PORTABLE_NAME_CHARACTERS, '_')
    .trim()
  return portable === '' || portable === '.' || portable === '..' ? UNNAMED_COPY : portable
}

/** `report.xlsx` as its `number`th copy: `report (2).xlsx`. */
function numberedName(name: string, number: number) {
  const extension = platformPath().extname(name)
  return `${name.slice(0, name.length - extension.length)} (${String(number)})${extension}`
}

/**
 * Existing directory entries in `entries` that could have been written for `name` (its sanitized
 * name first, then numbered copies `name (2).ext`, `name (3).ext`, ... in numeric order).
 */
export function matchingCopyCandidates(name: string, entries: readonly string[]) {
  const ownName = copyName(name)
  const extension = platformPath().extname(ownName)
  const stem = ownName.slice(0, ownName.length - extension.length)
  const prefix = `${stem} (`
  const suffix = `)${extension}`
  const numbered: { readonly entry: string; readonly number: number }[] = []
  let hasOwn = false
  for (const entry of entries) {
    if (entry === ownName) {
      hasOwn = true
      continue
    }
    if (!entry.startsWith(prefix) || !entry.endsWith(suffix)) continue
    const rawNumber = entry.slice(prefix.length, entry.length - suffix.length)
    if (!/^[1-9]\d*$/u.test(rawNumber)) continue
    numbered.push({ entry, number: Number(rawNumber) })
  }
  numbered.sort((left, right) => left.number - right.number)
  return hasOwn
    ? [ownName, ...numbered.map((item) => item.entry)]
    : numbered.map((item) => item.entry)
}

/** Creates `filePath` with `bytes`, or answers false when something is already there. */
function createWith(filePath: string, bytes: Uint8Array) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const created = yield* fs
      .writeFile(filePath, bytes, { flag: 'wx', mode: PRIVATE_COPY_MODE })
      .pipe(
        Effect.as(true),
        Effect.catch((error) =>
          isAlreadyExists(error)
            ? Effect.succeed(false)
            : // A copy cut short is removed, so no partial file keeps the name.
              fs.remove(filePath, { force: true }).pipe(Effect.andThen(Effect.fail(error))),
        ),
      )
    return created
  })
}

/** Streams `sourceFilePath` into a new exclusive `filePath`, or returns false if it exists. */
function createByStreamingFrom(filePath: string, sourceFilePath: string) {
  return Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const target = yield* fs.open(filePath, { flag: 'wx', mode: PRIVATE_COPY_MODE }).pipe(
        Effect.map(Option.some),
        Effect.catch((error) =>
          isAlreadyExists(error)
            ? Effect.succeed(Option.none<FileSystem.File>())
            : Effect.fail(error),
        ),
      )
      if (Option.isNone(target)) return false
      const copied = Effect.gen(function* () {
        const source = yield* fs.open(sourceFilePath, { flag: 'r' })
        while (true) {
          const read = yield* source.readAlloc(STREAM_COPY_CHUNK_BYTES)
          if (Option.isNone(read)) break
          yield* target.value.writeAll(read.value)
        }
        return true
      })
      return yield* copied.pipe(
        Effect.tapError(() => fs.remove(filePath, { force: true }).pipe(Effect.ignore)),
      )
    }),
  )
}

/**
 * Writes an attachment's copy into a folder under its own name, or the first free numbered one,
 * `name (2).ext` and on, and returns the name it got. It never replaces a file that is there:
 * the file is created exclusively, so a file that appears meanwhile is kept too.
 */
export function writeChatFolderCopy(folderPath: string, name: string, bytes: Uint8Array) {
  const ownName = copyName(name)
  return runPlatformEffect(
    Effect.gen(function* () {
      const path = yield* Path.Path
      for (let attempt = 1; attempt <= MAX_COPY_NAME_ATTEMPTS; attempt += 1) {
        const candidate = attempt === 1 ? ownName : numberedName(ownName, attempt)
        if (yield* createWith(path.join(folderPath, candidate), bytes)) return candidate
      }
      return yield* Effect.fail(new Error(`No free file name available for ${ownName}.`))
    }),
  )
}

/**
 * Streams a staged file into `folderPath` with exclusive creation (`wx`, mode 0600) and
 * auto-numbering, without loading the whole file into memory.
 */
export function copyFileIntoFolder(folderPath: string, name: string, sourceFilePath: string) {
  const ownName = copyName(name)
  return runPlatformEffect(
    Effect.gen(function* () {
      const path = yield* Path.Path
      for (let attempt = 1; attempt <= MAX_COPY_NAME_ATTEMPTS; attempt += 1) {
        const candidate = attempt === 1 ? ownName : numberedName(ownName, attempt)
        if (yield* createByStreamingFrom(path.join(folderPath, candidate), sourceFilePath)) {
          return candidate
        }
      }
      return yield* Effect.fail(new Error(`No free file name available for ${ownName}.`))
    }),
  )
}

/** Computes the lowercase hex SHA-256 of `filePath` by streaming in chunks. */
export function streamFileSha256(filePath: string) {
  return runPlatformEffect(
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const file = yield* fs.open(filePath, { flag: 'r' })
        const hash = sha256Hasher()
        while (true) {
          const read = yield* file.readAlloc(STREAM_COPY_CHUNK_BYTES)
          if (Option.isNone(read)) break
          hash.update(read.value)
        }
        return hash.digest('hex')
      }),
    ),
  )
}

/** Whether `filePath` is a file holding exactly `bytes`. */
export function fileHolds(filePath: string, bytes: Uint8Array) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const stats = yield* fs.lstat(filePath)
      if (stats.type !== 'File' || Number(stats.size) !== bytes.byteLength) return false
      return Buffer.from(bytes).equals(yield* fs.readFile(filePath))
    }).pipe(Effect.orElseSucceed(() => false)),
  )
}

/** Whether `candidatePath` is a regular file with the exact same size and SHA-256 as `sourcePath`. */
export function fileMatchesFile(candidatePath: string, sourcePath: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const [candidateStats, sourceStats] = yield* Effect.all([
        fs.lstat(candidatePath),
        fs.stat(sourcePath),
      ])
      if (candidateStats.type !== 'File' || sourceStats.type !== 'File') return false
      if (Number(candidateStats.size) !== Number(sourceStats.size)) return false
      const [candidateHash, sourceHash] = yield* Effect.promise(() =>
        Promise.all([streamFileSha256(candidatePath), streamFileSha256(sourcePath)]),
      )
      return candidateHash === sourceHash
    }).pipe(Effect.orElseSucceed(() => false)),
  )
}
