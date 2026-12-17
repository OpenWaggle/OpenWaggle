import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { isAlreadyExists } from '../platform/platform-file-errors'

/** How many names a copy tries, its own and then numbered ones, before it gives up. */
const MAX_COPY_NAME_ATTEMPTS = 1000
const UNNAMED_COPY = 'attachment'
/** A copy is its owner's alone, whatever the original allowed: other local users read none. */
const PRIVATE_COPY_MODE = 0o600
/** What Windows refuses in a file name, and control characters everywhere. */
const NON_PORTABLE_NAME_CHARACTERS = /[<>:"/\\|?*\p{Cc}]/gu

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

/**
 * Writes an attachment's copy into a Chat folder (ADR 0076) under its own name, or the first free
 * numbered one, `name (2).ext` and on, and returns the name it got. It never replaces a file that
 * is there: the file is created exclusively, so a file that appears meanwhile is kept too.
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
      return yield* Effect.fail(new Error(`The Chat folder has no free name for ${ownName}.`))
    }),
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
