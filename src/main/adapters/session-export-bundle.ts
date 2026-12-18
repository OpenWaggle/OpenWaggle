import * as NodeStream from '@effect/platform-node/NodeStream'
import { match } from '@diegogbrisa/ts-match'
import { canonicalJson } from '@shared/canonical-json'
import {
  SESSION_EXPORT_BUNDLE_SCHEMA_VERSION,
  type SessionExportBundleEntry,
  type SessionExportBundleManifest,
  type SessionExportManifest,
} from '@shared/types/session-export'
import { mapInOrder } from '@shared/utils/all-in-order'
import * as Effect from 'effect/Effect'
import * as Stream from 'effect/Stream'
import { loadJsZip } from './jszip/jszip'
import { sha256Hasher } from './platform/hashing'
import { platformPath, platformPathFor } from '../platform/platform-services'

const BUNDLE_MANIFEST_PATH = 'manifest.json'
const BUNDLE_TRANSCRIPT_PATH = 'session.jsonl'
const LINE_FEED_BYTE = 10
const READ_BUFFER_BYTES = 1024 * 1024
/** Sources measured and hashed at once; each holds a 1 MiB read buffer while it runs. */
const HASH_CONCURRENCY = 4

/**
 * What the bundle needs of an open file: reads and writes by position that answer the bytes they
 * moved, its size and a flush. The export's exclusive files (protected-files) are such files.
 */
export interface SessionExportBundleFile {
  read(buffer: Uint8Array, offset: number, length: number, position: number): Promise<number>
  write(buffer: Uint8Array, offset: number, length: number, position: number): Promise<number>
  size(): Promise<number>
  sync(): Promise<void>
}

export interface SessionExportBundleSource {
  readonly path: string
  readonly handle: Pick<SessionExportBundleFile, 'read' | 'size'>
  readonly offset?: number
  readonly size?: number
}

/** A Promise step of the bundle as an effect that fails with what the Promise rejected with. */
function attempt<A>(step: () => Promise<A>) {
  return Effect.tryPromise({ try: step, catch: (cause) => cause })
}

function sourceSize(source: SessionExportBundleSource) {
  if (source.size !== undefined) return Effect.succeed(source.size)
  return attempt(async () => (await source.handle.size()) - (source.offset ?? 0))
}

function throwIfAborted(signal?: AbortSignal) {
  if (!signal?.aborted) return
  throw signal.reason instanceof Error ? signal.reason : new Error('Export finalization cancelled.')
}

/** Up to `length` bytes of `source` from `position` (relative to its offset), fewer at its end. */
function readAt(
  source: SessionExportBundleSource,
  position: number,
  length: number,
  signal?: AbortSignal,
) {
  return attempt(async () => {
    throwIfAborted(signal)
    const buffer = Buffer.allocUnsafe(length)
    const bytesRead = await source.handle.read(buffer, 0, length, (source.offset ?? 0) + position)
    return bytesRead === length ? buffer : buffer.subarray(0, bytesRead)
  })
}

/** The bytes of `source`, read with positional reads of at most 1 MiB. */
function sourceChunks(source: SessionExportBundleSource, signal?: AbortSignal) {
  return Stream.unwrap(
    Effect.map(sourceSize(source), (size) =>
      Stream.unfold(0, (position) =>
        position >= size
          ? Effect.undefined
          : Effect.flatMap(
              readAt(source, position, Math.min(READ_BUFFER_BYTES, size - position), signal),
              (chunk) =>
                chunk.byteLength === 0
                  ? Effect.fail(new Error(`Bundle entry became unreadable: ${source.path}`))
                  : Effect.succeed([chunk, position + chunk.byteLength] as const),
            ),
      ),
    ),
  )
}

function sha256(source: SessionExportBundleSource, signal?: AbortSignal) {
  return sourceChunks(source, signal).pipe(
    Stream.runFold(sha256Hasher, (hash, chunk) => hash.update(chunk)),
    Effect.map((hash) => hash.digest('hex')),
  )
}

function mediaType(filePath: string) {
  const path = platformPath()
  if (filePath === BUNDLE_TRANSCRIPT_PATH) return 'application/x-ndjson'
  return match(path.extname(filePath).toLowerCase())
    .with('.json', () => 'application/json')
    .with('.md', '.markdown', () => 'text/markdown; charset=utf-8')
    .with('.txt', () => 'text/plain; charset=utf-8')
    .with('.pdf', () => 'application/pdf')
    .with('.png', () => 'image/png')
    .with('.jpg', '.jpeg', () => 'image/jpeg')
    .with('.webp', () => 'image/webp')
    .otherwise(() => 'application/octet-stream')
}

function assertUniqueBundleSourcePaths(sources: readonly SessionExportBundleSource[]) {
  const seen = new Set([BUNDLE_MANIFEST_PATH])
  for (const source of sources) {
    const normalized = platformPathFor('posix').normalize(source.path.replaceAll('\\', '/'))
    if (seen.has(normalized)) throw new Error(`Duplicate bundle entry path: ${normalized}`)
    if (
      normalized !== source.path ||
      normalized === '.' ||
      normalized === '..' ||
      normalized.startsWith('../') ||
      platformPathFor('posix').isAbsolute(normalized)
    ) {
      throw new Error(`Bundle entry path is not canonical: ${source.path}`)
    }
    seen.add(normalized)
  }
}

function bundleEntry(source: SessionExportBundleSource, signal?: AbortSignal) {
  return Effect.all({
    path: Effect.succeed(source.path),
    mediaType: Effect.sync(() => mediaType(source.path)),
    size: sourceSize(source),
    sha256: sha256(source, signal),
  })
}

function recordKind(value: unknown) {
  if (typeof value !== 'object' || value === null || !('record' in value)) return undefined
  return value.record
}

function transcriptLineFailure(line: string, lineNumber: number) {
  if (!line) {
    return Effect.fail(
      new Error(`Bundle transcript contains an empty record at line ${lineNumber}.`),
    )
  }
  return Effect.flatMap(
    Effect.try({
      try: () => {
        const record: unknown = JSON.parse(line)
        return record
      },
      catch: (cause) => cause,
    }),
    (record) => {
      const kind = recordKind(record)
      if (lineNumber === 1 && kind !== 'manifest') {
        return Effect.fail(
          new Error('Bundle transcript must start with the export manifest record.'),
        )
      }
      if (lineNumber > 1 && kind !== 'node') {
        return Effect.fail(
          new Error(`Bundle transcript contains an invalid record at line ${lineNumber}.`),
        )
      }
      return Effect.void
    },
  )
}

/** Checks the transcript line by line: the manifest record, then node records, each on a line. */
function validateTranscript(source: SessionExportBundleSource, signal?: AbortSignal) {
  return Effect.gen(function* () {
    yield* Effect.try({ try: () => throwIfAborted(signal), catch: (cause) => cause })
    const transcriptSize = yield* sourceSize(source)
    if (transcriptSize === 0) return yield* Effect.fail(new Error('Bundle transcript is empty.'))
    const trailing = yield* readAt(source, transcriptSize - 1, 1)
    if (trailing[0] !== LINE_FEED_BYTE) {
      return yield* Effect.fail(new Error('Bundle transcript must end with a newline.'))
    }
    let lineNumber = 0
    yield* sourceChunks(source, signal).pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.runForEach((line) => {
        lineNumber += 1
        return transcriptLineFailure(line, lineNumber)
      }),
    )
  })
}

/** Writes all of `chunk` at `position`; answers the position after it. */
export async function writeAt(
  file: Pick<SessionExportBundleFile, 'write'>,
  chunk: Uint8Array,
  position: number,
  signal?: AbortSignal,
) {
  let offset = 0
  while (offset < chunk.byteLength) {
    throwIfAborted(signal)
    const bytesWritten = await file.write(
      chunk,
      offset,
      chunk.byteLength - offset,
      position + offset,
    )
    if (bytesWritten === 0) throw new Error('Export artifact write made no progress.')
    offset += bytesWritten
  }
  return position + offset
}

/** Writes the archive JSZip streams out to `destination` from its start. */
function writeArchive(
  archive: NodeJS.ReadableStream,
  destination: SessionExportBundleFile,
  signal?: AbortSignal,
) {
  let position = 0
  return NodeStream.fromReadable<Uint8Array, unknown>({
    evaluate: () => archive,
    onError: (cause) => cause,
  }).pipe(
    Stream.runForEach((chunk) =>
      attempt(async () => {
        position = await writeAt(destination, chunk, position, signal)
      }),
    ),
  )
}

export async function finalizeSessionExportBundle(input: {
  readonly sources: readonly SessionExportBundleSource[]
  readonly destinationHandle: SessionExportBundleFile
  readonly exportManifest: SessionExportManifest
  readonly signal?: AbortSignal
}) {
  assertUniqueBundleSourcePaths(input.sources)
  const transcript = input.sources.find((source) => source.path === BUNDLE_TRANSCRIPT_PATH)
  if (!transcript) throw new Error('Bundle transcript is missing.')
  await Effect.runPromise(validateTranscript(transcript, input.signal))
  // Each source is measured and hashed with positional reads, so a few can run at once. The first
  // failure in path order is the one reported, as when they were hashed in turn.
  const sorted = [...input.sources].sort((left, right) => left.path.localeCompare(right.path))
  const entries: SessionExportBundleEntry[] = await mapInOrder(sorted, HASH_CONCURRENCY, (source) =>
    Effect.runPromise(bundleEntry(source, input.signal)),
  )
  const manifest = {
    schemaVersion: SESSION_EXPORT_BUNDLE_SCHEMA_VERSION,
    kind: 'openwaggle-session-export-bundle',
    export: input.exportManifest,
    entries,
  } satisfies SessionExportBundleManifest

  const JSZip = await loadJsZip()
  const zip = new JSZip()
  for (const source of input.sources) {
    zip.file(source.path, NodeStream.toReadableNever(sourceChunks(source, input.signal)))
  }
  zip.file(BUNDLE_MANIFEST_PATH, `${canonicalJson(manifest)}\n`)
  const archive = zip.generateNodeStream({
    type: 'nodebuffer',
    streamFiles: true,
    compression: 'DEFLATE',
  })
  await Effect.runPromise(writeArchive(archive, input.destinationHandle, input.signal))
  await input.destinationHandle.sync()
}
