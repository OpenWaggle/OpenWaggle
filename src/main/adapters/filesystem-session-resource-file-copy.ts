import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import { sha256Hasher } from './platform/hashing'
import { fileSizeBytes } from '../platform/platform-file-errors'

const SHA256_PATTERN = /^[a-f0-9]{64}$/u
/**
 * Bytes copied per read and write. In 64 KiB steps, as Node's read stream read, a 10 MB copy on
 * the platform FileSystem took longer than the stream did; in 1 MiB steps it is faster.
 */
const COPY_CHUNK_BYTES = 1024 * 1024

interface CopyBoundedSessionResourceFileInput {
  readonly sourcePath: string
  readonly temporaryPath: string
  readonly expectedSizeBytes: number
  readonly expectedSha256?: string
  readonly maxSizeBytes: number
}

function limitsAreValid(input: CopyBoundedSessionResourceFileInput) {
  return (
    Number.isSafeInteger(input.expectedSizeBytes) &&
    input.expectedSizeBytes >= 0 &&
    Number.isSafeInteger(input.maxSizeBytes) &&
    input.maxSizeBytes > 0 &&
    input.expectedSizeBytes <= input.maxSizeBytes &&
    (input.expectedSha256 === undefined || SHA256_PATTERN.test(input.expectedSha256))
  )
}

const sizeChanged = () =>
  Effect.fail(new Error('Session resource source size changed before it could be copied.'))

/** Copies the open `source` into a new file at the temporary path, hashing what it copies. */
function copyInto(source: FileSystem.File, input: CopyBoundedSessionResourceFileInput) {
  return Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const target = yield* fs.open(input.temporaryPath, { flag: 'wx' })
      const hash = sha256Hasher()
      let sizeBytes = 0
      while (true) {
        const read = yield* source.readAlloc(COPY_CHUNK_BYTES)
        if (Option.isNone(read)) break
        const chunk = read.value
        if (
          chunk.byteLength > input.expectedSizeBytes - sizeBytes ||
          chunk.byteLength > input.maxSizeBytes - sizeBytes
        ) {
          return yield* Effect.fail(new Error('Session resource source exceeds its allowed size.'))
        }
        yield* target.writeAll(chunk)
        hash.update(chunk)
        sizeBytes += chunk.byteLength
      }
      if (sizeBytes !== input.expectedSizeBytes) return yield* sizeChanged()
      const sha256 = hash.digest('hex')
      if (input.expectedSha256 && sha256 !== input.expectedSha256) {
        return yield* Effect.fail(
          new Error('Session resource source contents changed before it could be copied.'),
        )
      }
      return { sha256, sizeBytes }
    }),
  ).pipe(
    Effect.onError(() =>
      Effect.ignore(
        FileSystem.FileSystem.use((fs) => fs.remove(input.temporaryPath, { force: true })),
      ),
    ),
  )
}

/**
 * Copies the regular file at `sourcePath` to a new file at `temporaryPath`, refusing a source whose
 * size is not the expected one or whose contents do not hash to the expected digest.
 */
export function copyBoundedSessionResourceFile(input: CopyBoundedSessionResourceFileInput) {
  return Effect.scoped(
    Effect.gen(function* () {
      if (!limitsAreValid(input)) {
        return yield* Effect.fail(new Error('Session resource file copy limits are invalid.'))
      }
      const fs = yield* FileSystem.FileSystem
      const source = yield* fs.open(input.sourcePath)
      const info = yield* source.stat
      const size = fileSizeBytes(info)
      if (info.type !== 'File' || size !== input.expectedSizeBytes || size > input.maxSizeBytes) {
        return yield* sizeChanged()
      }
      return yield* copyInto(source, input)
    }),
  )
}
