import * as NodeStream from '@effect/platform-node/NodeStream'
import * as Effect from 'effect/Effect'
import * as Stream from 'effect/Stream'
import type { Entry } from 'yauzl'
import { platformPath } from '../../platform/platform-services'
import { withFileSystem } from '../../platform/platform-file-errors'
import { loadYauzl } from '../yauzl/yauzl'

/**
 * Unpacks a ZIP archive held in memory into `destination`, refusing what could write outside it or
 * exhaust the disk: absolute, drive-letter, backslash and `..` entry names, symbolic links and
 * special files, encrypted entries, and more than 10,000 entries, 128 MiB in one entry or 256 MiB
 * in all. Every error message starts with `label` ("MCPB archive", "Extension archive"), so the
 * person knows which archive was refused. Files are written owner-only (0600, or 0700 when the
 * archive marks them executable).
 */

const MAX_ARCHIVE_ENTRIES = 10_000
const MAX_ENTRY_BYTES = 128 * 1_024 * 1_024
const MAX_EXTRACTED_BYTES = 256 * 1_024 * 1_024
const MAX_ENTRY_NAME_LENGTH = 1_024
const UNIX_FILE_TYPE_MASK = 0o170000
const UNIX_DIRECTORY = 0o040000
const UNIX_REGULAR_FILE = 0o100000
const UNIX_SYMBOLIC_LINK = 0o120000
const UNIX_MODE_SHIFT = 16
const UNIX_MODE_MASK = 0xffff
const UNIX_EXECUTABLE_MASK = 0o111
const DIRECTORY_MODE = 0o700
const REGULAR_FILE_MODE = 0o600

function unixMode(entry: Entry) {
  return (entry.externalFileAttributes >>> UNIX_MODE_SHIFT) & UNIX_MODE_MASK
}

function archivePath(entry: Entry, label: string) {
  const fileName = entry.fileName
  if (
    !fileName ||
    fileName.length > MAX_ENTRY_NAME_LENGTH ||
    fileName.includes('\\') ||
    fileName.includes('\0') ||
    // A POSIX absolute path: ZIP entry names are `/`-separated.
    fileName.startsWith('/') ||
    /^[A-Za-z]:/.test(fileName)
  ) {
    throw new Error(`${label} contains an unsafe path: ${JSON.stringify(fileName)}.`)
  }
  const normalized = fileName.endsWith('/') ? fileName.slice(0, -1) : fileName
  const segments = normalized.split('/')
  if (
    segments.length === 0 ||
    segments.some((segment) => !segment || segment === '.' || segment === '..')
  ) {
    throw new Error(`${label} contains an unsafe path: ${JSON.stringify(fileName)}.`)
  }
  return segments
}

function entryKind(entry: Entry, label: string) {
  const mode = unixMode(entry)
  const fileType = mode & UNIX_FILE_TYPE_MASK
  if (fileType === UNIX_SYMBOLIC_LINK) {
    throw new Error(`${label} contains a symbolic link: ${entry.fileName}.`)
  }
  const directory = entry.fileName.endsWith('/') || fileType === UNIX_DIRECTORY
  if (fileType !== 0 && fileType !== UNIX_DIRECTORY && fileType !== UNIX_REGULAR_FILE) {
    throw new Error(`${label} contains an unsupported special file: ${entry.fileName}.`)
  }
  if (directory && entry.uncompressedSize !== 0) {
    throw new Error(`${label} directory contains file data: ${entry.fileName}.`)
  }
  return { directory, executable: (mode & UNIX_EXECUTABLE_MASK) !== 0 }
}

function validateEntrySize(entry: Entry, extractedBytes: number, label: string) {
  if (
    !Number.isSafeInteger(entry.uncompressedSize) ||
    entry.uncompressedSize < 0 ||
    entry.uncompressedSize > MAX_ENTRY_BYTES ||
    extractedBytes + entry.uncompressedSize > MAX_EXTRACTED_BYTES
  ) {
    throw new Error(`${label} entry exceeded the extraction safety limit: ${entry.fileName}.`)
  }
  return extractedBytes + entry.uncompressedSize
}

export interface SafeZipExtractionInput {
  readonly archive: Buffer
  readonly destination: string
  /** Starts every error message, such as "MCPB archive". */
  readonly label: string
}

export async function extractZipArchiveSafely(input: SafeZipExtractionInput) {
  const { archive, destination, label } = input
  const yauzl = await loadYauzl()
  const zip = await yauzl.fromBufferPromise(archive, {
    autoClose: false,
    decodeStrings: true,
    lazyEntries: true,
    strictFileNames: true,
    validateEntrySizes: true,
  })
  if (zip.entryCount > MAX_ARCHIVE_ENTRIES) {
    zip.close()
    throw new Error(`${label} exceeded the entry-count safety limit.`)
  }

  let extractedBytes = 0
  let entryCount = 0
  try {
    for await (const entry of zip.eachEntry()) {
      entryCount += 1
      if (entryCount > MAX_ARCHIVE_ENTRIES) {
        throw new Error(`${label} exceeded the entry-count safety limit.`)
      }
      if (entry.isEncrypted() || !entry.canDecodeFileData()) {
        throw new Error(`${label} entry cannot be safely decoded: ${entry.fileName}.`)
      }
      extractedBytes = validateEntrySize(entry, extractedBytes, label)
      const segments = archivePath(entry, label)
      const path = platformPath()
      const target = path.join(destination, ...segments)
      const kind = entryKind(entry, label)
      if (kind.directory) {
        await withFileSystem((fs) =>
          fs.makeDirectory(target, { recursive: true, mode: DIRECTORY_MODE }),
        )
        continue
      }

      const stream = await zip.openReadStreamPromise(entry)
      const fileMode = kind.executable ? DIRECTORY_MODE : REGULAR_FILE_MODE
      await withFileSystem((fs) =>
        Effect.gen(function* () {
          yield* fs.makeDirectory(path.dirname(target), { recursive: true, mode: DIRECTORY_MODE })
          yield* NodeStream.fromReadable<Uint8Array, unknown>({
            evaluate: () => stream,
            onError: (error) => error,
          }).pipe(Stream.run(fs.sink(target, { flag: 'wx', mode: fileMode })))
          yield* fs.chmod(target, fileMode)
        }),
      )
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith(label)) throw error
    throw new Error(
      `${label} contains an unsafe path or invalid ZIP metadata: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  } finally {
    zip.close()
  }
}
