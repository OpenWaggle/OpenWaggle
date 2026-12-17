import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { sha256Hasher } from '../adapters/platform/hashing'
import { runPlatformEffect } from '../platform/platform-services'
import { fileSizeBytes } from '../platform/platform-file-errors'

/**
 * Where the entries a Session's projection was read from end in its Pi file, and enough of the
 * bytes before that point to tell the file only grew since (D6, ADR 0051).
 *
 * Pi appends one JSON line per entry and never edits a line in place, so while the file only
 * grows, everything before `offset` is what the projection was read from. `pi --resume`
 * upgrading an older format, a Session's entry-id repair (ADR 0049) and a rewrite by another
 * program all replace the file's lines: the header (in the first bytes) or the last projected
 * line (which ends at `offset`) then differ, or the file is shorter, and the projection is read
 * again from the whole file, as before.
 */
export interface PiSessionFileTail {
  /** The byte just after the newline ending the last projected entry. */
  readonly offset: number
  /** Where the last projected entry's line starts. */
  readonly lineStart: number
  /** sha256 of the file's first bytes and of the last projected entry's line. */
  readonly digest: string
  /** The Pi id of the last projected entry, read from its line. */
  readonly lastEntryId: string
}

/** The bytes of the header end of the file covered by the digest. */
const HEAD_BYTES = 64 * 1024
/** A last line longer than this is not looked for; the next projection reads the whole file. */
const MAX_LAST_LINE_BYTES = 16 * 1024 * 1024
const BACKWARD_READ_BYTES = 64 * 1024
const NEWLINE = 0x0a
/** Decodes an entry's line as `Buffer.toString('utf8')` did: a byte order mark is kept. */
const LINE_DECODER = new TextDecoder('utf-8', { ignoreBOM: true })

function digestOf(head: Uint8Array, lastLine: Uint8Array) {
  return sha256Hasher()
    .update(String(head.length))
    .update(':')
    .update(head)
    .update(lastLine)
    .digest('base64')
}

/** The bytes from `start` to `end`, fewer when the file ends sooner. */
function readRange(file: FileSystem.File, start: number, end: number) {
  return Effect.gen(function* () {
    const buffer = new Uint8Array(Math.max(0, end - start))
    let read = 0
    while (read < buffer.length) {
      const bytes = yield* file.read(buffer.subarray(read), { position: BigInt(start + read) })
      if (bytes === 0) break
      read += bytes
    }
    return read === buffer.length ? buffer : buffer.subarray(0, read)
  })
}

function entryIdOfLine(line: Uint8Array) {
  try {
    const entry: unknown = JSON.parse(LINE_DECODER.decode(line))
    if (typeof entry !== 'object' || entry === null || !('id' in entry)) return null
    if ('type' in entry && entry.type === 'session') return null
    return typeof entry.id === 'string' ? entry.id : null
  } catch {
    return null
  }
}

/** Where the line that ends at `offset` (a newline at `offset - 1`) starts, or null. */
function lineStartBefore(file: FileSystem.File, offset: number) {
  return Effect.gen(function* () {
    let end = offset - 1
    while (end > 0 && offset - end <= MAX_LAST_LINE_BYTES) {
      const start = Math.max(0, end - BACKWARD_READ_BYTES)
      const chunk = yield* readRange(file, start, end)
      const newline = chunk.lastIndexOf(NEWLINE)
      if (newline >= 0) return start + newline + 1
      end = start
    }
    return end === 0 ? 0 : null
  })
}

/** The line that ends at `offset - 1` in `chunk`, which holds the bytes from `chunkStart`. */
function lineStartInChunk(chunk: Uint8Array, chunkStart: number) {
  const newline = chunk.subarray(0, chunk.length - 1).lastIndexOf(NEWLINE)
  if (newline >= 0) return chunkStart + newline + 1
  return chunkStart === 0 ? 0 : null
}

/**
 * The tail ending at `offset`. The last `BACKWARD_READ_BYTES` are read once, which holds the
 * last line and, in a smaller file, the head too; a longer last line is looked for backwards.
 */
function tailEndingAt(file: FileSystem.File, offset: number) {
  return Effect.gen(function* () {
    if (offset <= 0) return null
    const chunkStart = Math.max(0, offset - BACKWARD_READ_BYTES)
    const chunk = yield* readRange(file, chunkStart, offset)
    if (chunk.length !== offset - chunkStart || chunk[chunk.length - 1] !== NEWLINE) return null
    const lineStart = lineStartInChunk(chunk, chunkStart) ?? (yield* lineStartBefore(file, offset))
    if (lineStart === null) return null
    const lastLine =
      lineStart >= chunkStart
        ? chunk.subarray(lineStart - chunkStart, chunk.length - 1)
        : yield* readRange(file, lineStart, offset - 1)
    const lastEntryId = entryIdOfLine(lastLine)
    if (lastEntryId === null) return null
    const headEnd = Math.min(HEAD_BYTES, lineStart)
    const head = chunkStart === 0 ? chunk.subarray(0, headEnd) : yield* readRange(file, 0, headEnd)
    const tail: PiSessionFileTail = {
      offset,
      lineStart,
      digest: digestOf(head, lastLine),
      lastEntryId,
    }
    return tail
  })
}

/** `read` over the open file; null when the file is missing or cannot be read. */
function withFile<A, R>(
  path: string,
  read: (file: FileSystem.File) => Effect.Effect<A, unknown, R>,
) {
  return Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      return yield* read(yield* fs.open(path, { flag: 'r' }))
    }),
  ).pipe(
    // A missing or unreadable file has no tail; the next projection reads it whole.
    Effect.orElseSucceed(() => null),
  )
}

/**
 * The file's stat and its tail, read through one open file: the tail ends at most at the size the
 * stat gave, so an entry appended in between is read next time. Null when it cannot be read.
 */
export function piSessionFileInfoAndTail(path: string) {
  return withFile(path, (file) =>
    Effect.gen(function* () {
      const info = yield* file.stat
      return { info, tail: yield* tailEndingAt(file, fileSizeBytes(info)) }
    }),
  )
}

/**
 * The tail of the file as it is now: its last line, when that is a complete Pi entry. Null when
 * the file ends in a partial line (a writer is still appending) or its last line is not an entry.
 */
export function readPiSessionFileTail(path: string) {
  return runPlatformEffect(Effect.map(piSessionFileInfoAndTail(path), (read) => read?.tail ?? null))
}

/** The tail of the first `size` bytes of a file's content, as `readPiSessionFileTail` reads it. */
export function piSessionFileTailOf(content: Uint8Array) {
  const offset = content.length
  if (offset === 0 || content[offset - 1] !== NEWLINE) return null
  const lastLineEnd = offset - 1
  const newline = lastLineEnd > 0 ? content.lastIndexOf(NEWLINE, lastLineEnd - 1) : -1
  const lineStart = newline < 0 ? 0 : newline + 1
  if (offset - lineStart > MAX_LAST_LINE_BYTES) return null
  const lastLine = content.subarray(lineStart, offset - 1)
  const lastEntryId = entryIdOfLine(lastLine)
  if (lastEntryId === null) return null
  const head = content.subarray(0, Math.min(HEAD_BYTES, lineStart))
  return { offset, lineStart, digest: digestOf(head, lastLine), lastEntryId }
}

/**
 * Whether the file still holds the tail's bytes where they were: it is at least as long, and its
 * first bytes and the tail's last line are unchanged. Only then is it a file that grew since.
 */
export async function piSessionFileStillHasTail(path: string, tail: PiSessionFileTail) {
  const holds = await runPlatformEffect(
    withFile(path, (file) =>
      Effect.gen(function* () {
        if (fileSizeBytes(yield* file.stat) < tail.offset) return false
        const headEnd = Math.min(HEAD_BYTES, tail.lineStart)
        // A small file is read in one piece; a larger one as its head and its last line.
        const start = tail.offset <= BACKWARD_READ_BYTES ? 0 : tail.lineStart
        const bytes = yield* readRange(file, start, tail.offset)
        if (bytes.length !== tail.offset - start) return false
        const head = start === 0 ? bytes.subarray(0, headEnd) : yield* readRange(file, 0, headEnd)
        const lastLine = bytes.subarray(tail.lineStart - start, bytes.length - 1)
        return bytes[bytes.length - 1] === NEWLINE && digestOf(head, lastLine) === tail.digest
      }),
    ),
  )
  return holds === true
}

/**
 * The bytes appended after the tail, up to `end`, read without blocking the event loop; null when
 * the file cannot be read.
 */
export function readPiSessionFileAfterTail(path: string, tail: PiSessionFileTail, end: number) {
  return runPlatformEffect(withFile(path, (file) => readRange(file, tail.offset, end)))
}

/** `piSessionFileStillHasTail` for content already read, as a refresh reads the whole file. */
export function piSessionFileContentHasTail(content: Uint8Array, tail: PiSessionFileTail) {
  if (content.length < tail.offset || content[tail.offset - 1] !== NEWLINE) return false
  const lastLine = content.subarray(tail.lineStart, tail.offset - 1)
  const head = content.subarray(0, Math.min(HEAD_BYTES, tail.lineStart))
  return digestOf(head, lastLine) === tail.digest
}
