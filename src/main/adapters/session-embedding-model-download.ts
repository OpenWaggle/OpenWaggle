/**
 * Writing one pinned model file (session-embedding-model-files.ts): streamed into a uniquely named
 * `<file>.<uuid>.download` beside its target, hashed as it arrives and renamed into place only when
 * its SHA-256 matches. A process that dies mid-download leaves its partial file behind;
 * `removeStaleDownloads` clears those before the next download starts.
 */
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import * as Stream from 'effect/Stream'
import { runPlatformEffect } from '../platform/platform-services'
import { sha256Hasher } from './platform/hashing'

const PARTIAL_SUFFIX = '.download'
const HTTP_OK_MINIMUM = 200
const HTTP_OK_MAXIMUM = 299
const NO_ENTRIES: readonly string[] = []

export interface ModelFileDownload {
  readonly url: string
  readonly path: string
  readonly sha256: string
  readonly target: string
  readonly fetch: (url: string) => Promise<Response>
  readonly progress: (bytes: number) => void
}

/** The file's SHA-256 is `sha256`, read in chunks so a model file is never held whole. */
export function fileHashMatches(filePath: string, sha256: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const hash = sha256Hasher()
      yield* fs
        .stream(filePath)
        .pipe(Stream.runForEach((chunk) => Effect.sync(() => hash.update(chunk))))
      return hash.digest('hex') === sha256
    }),
  )
}

/**
 * Removes every partial download under `directory`; none is in progress when this runs. Best
 * effort: a file another process holds (EBUSY, EPERM on Windows) stays, and the download goes on.
 */
export function removeStaleDownloads(directory: string) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const entries = yield* fs
        .readDirectory(directory, { recursive: true })
        .pipe(Effect.orElseSucceed(() => NO_ENTRIES))
      yield* Effect.forEach(
        entries.filter((entry) => entry.endsWith(PARTIAL_SUFFIX)),
        (entry) => fs.remove(path.join(directory, entry), { force: true }).pipe(Effect.ignore),
        { concurrency: 'unbounded', discard: true },
      )
    }),
  )
}

/** The file's size in bytes, or null when it cannot be read. */
export function modelFileSize(filePath: string) {
  return FileSystem.FileSystem.use((fs) => fs.stat(filePath)).pipe(
    Effect.map((info) => Number(info.size)),
    Effect.orElseSucceed(() => null),
  )
}

/**
 * Whether `directory` holds a verified download: the manifest written after verification, and
 * every file at its pinned size. One run for the whole check, which a launch makes per root.
 */
export function verifiedModelDirectory(
  directory: string,
  manifest: string,
  files: readonly { readonly path: string; readonly bytes: number }[],
) {
  return Effect.gen(function* () {
    const path = yield* Path.Path
    const expected = [{ path: manifest, bytes: null }, ...files]
    // Read at once: a launch checks these before the first search.
    const sizes = yield* Effect.forEach(
      expected,
      (file) => modelFileSize(path.join(directory, file.path)),
      { concurrency: 'unbounded' },
    )
    return expected.every((file, index) =>
      file.bytes === null ? sizes[index] !== null : sizes[index] === file.bytes,
    )
  })
}

/** A rejected Promise of the download (fetch, a body read) fails with what it rejected with. */
function attempt<A>(promise: () => Promise<A>) {
  return Effect.tryPromise({ try: promise, catch: (cause) => cause })
}

/** Streams the response body into `partial`, hashing and counting each chunk; answers the hash. */
function writeBody(partial: string, body: ReadableStream<Uint8Array>, download: ModelFileDownload) {
  return Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const hash = sha256Hasher()
      const reader = body.getReader()
      const handle = yield* fs.open(partial, { flag: 'w' })
      while (true) {
        const chunk = yield* attempt(() => reader.read())
        if (chunk.done) break
        hash.update(chunk.value)
        download.progress(chunk.value.byteLength)
        yield* handle.writeAll(chunk.value)
      }
      return hash.digest('hex')
    }),
  )
}

export function downloadModelFile(download: ModelFileDownload) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const response = yield* attempt(() => download.fetch(download.url))
      if (response.status < HTTP_OK_MINIMUM || response.status > HTTP_OK_MAXIMUM) {
        return yield* Effect.fail(new Error(`${download.path}: HTTP ${String(response.status)}`))
      }
      const body = response.body
      if (body === null) return yield* Effect.fail(new Error(`${download.path}: empty response`))
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      yield* fs.makeDirectory(path.dirname(download.target), { recursive: true })
      const partial = `${download.target}.${globalThis.crypto.randomUUID()}${PARTIAL_SUFFIX}`
      yield* Effect.gen(function* () {
        const actual = yield* writeBody(partial, body, download)
        if (actual !== download.sha256) {
          return yield* Effect.fail(
            new Error(`${download.path} failed its integrity check (SHA-256 ${actual})`),
          )
        }
        yield* fs.rename(partial, download.target)
      }).pipe(Effect.ensuring(fs.remove(partial, { force: true }).pipe(Effect.ignore)))
    }),
  )
}
