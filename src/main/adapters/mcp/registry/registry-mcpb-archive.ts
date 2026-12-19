import * as NodeStream from '@effect/platform-node/NodeStream'
import * as Effect from 'effect/Effect'
import * as Stream from 'effect/Stream'
import type { Entry } from 'yauzl'
import { platformPath } from '../../../platform/platform-services'
import { withFileSystem } from '../../../platform/platform-file-errors'
import { loadYauzl } from '../../yauzl/yauzl'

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

function archivePath(entry: Entry) {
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
    throw new Error(`MCPB archive contains an unsafe path: ${JSON.stringify(fileName)}.`)
  }
  const normalized = fileName.endsWith('/') ? fileName.slice(0, -1) : fileName
  const segments = normalized.split('/')
  if (
    segments.length === 0 ||
    segments.some((segment) => !segment || segment === '.' || segment === '..')
  ) {
    throw new Error(`MCPB archive contains an unsafe path: ${JSON.stringify(fileName)}.`)
  }
  return segments
}

function entryKind(entry: Entry) {
  const mode = unixMode(entry)
  const fileType = mode & UNIX_FILE_TYPE_MASK
  if (fileType === UNIX_SYMBOLIC_LINK) {
    throw new Error(`MCPB archive contains a symbolic link: ${entry.fileName}.`)
  }
  const directory = entry.fileName.endsWith('/') || fileType === UNIX_DIRECTORY
  if (fileType !== 0 && fileType !== UNIX_DIRECTORY && fileType !== UNIX_REGULAR_FILE) {
    throw new Error(`MCPB archive contains an unsupported special file: ${entry.fileName}.`)
  }
  if (directory && entry.uncompressedSize !== 0) {
    throw new Error(`MCPB archive directory contains file data: ${entry.fileName}.`)
  }
  return { directory, executable: (mode & UNIX_EXECUTABLE_MASK) !== 0 }
}

function validateEntrySize(entry: Entry, extractedBytes: number) {
  if (
    !Number.isSafeInteger(entry.uncompressedSize) ||
    entry.uncompressedSize < 0 ||
    entry.uncompressedSize > MAX_ENTRY_BYTES ||
    extractedBytes + entry.uncompressedSize > MAX_EXTRACTED_BYTES
  ) {
    throw new Error(`MCPB archive entry exceeded the extraction safety limit: ${entry.fileName}.`)
  }
  return extractedBytes + entry.uncompressedSize
}

export async function extractMcpbArchive(archive: Buffer, destination: string) {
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
    throw new Error('MCPB archive exceeded the entry-count safety limit.')
  }

  let extractedBytes = 0
  let entryCount = 0
  try {
    for await (const entry of zip.eachEntry()) {
      entryCount += 1
      if (entryCount > MAX_ARCHIVE_ENTRIES) {
        throw new Error('MCPB archive exceeded the entry-count safety limit.')
      }
      if (entry.isEncrypted() || !entry.canDecodeFileData()) {
        throw new Error(`MCPB archive entry cannot be safely decoded: ${entry.fileName}.`)
      }
      extractedBytes = validateEntrySize(entry, extractedBytes)
      const segments = archivePath(entry)
      const path = platformPath()
      const target = path.join(destination, ...segments)
      const kind = entryKind(entry)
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
    if (error instanceof Error && error.message.startsWith('MCPB archive')) throw error
    throw new Error(
      `MCPB archive contains an unsafe path or invalid ZIP metadata: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  } finally {
    zip.close()
  }
}
