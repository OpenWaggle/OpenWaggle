import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import {
  type BoundedDirectoryEntry,
  readDirectoryEntriesUpTo,
} from '../adapters/protected-files/bounded-directory'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { isPlatformFailure } from '../platform/platform-file-errors'

/** Where the header stops counting a Chat folder's files; the count then shows as "1,000+". */
export const CHAT_FOLDER_FILES_COUNT_LIMIT = 1_000
/** The most files the header's Files popover lists; it says how many more there are. */
export const CHAT_FOLDER_FILES_LIST_LIMIT = 50
/**
 * The most folders one listing reads. Files alone did not bound the walk: a tree of folders that
 * hold no files, or only hidden ones, was read to its end.
 */
export const CHAT_FOLDER_FILES_FOLDER_LIMIT = 1_000
/**
 * The most entries, hidden ones included, read from one folder. A folder of a million files is
 * read no further, and only the names read are sorted, so neither the read nor the sort grows with
 * the folder.
 */
export const CHAT_FOLDER_FILES_ENTRIES_PER_FOLDER_LIMIT = 10_000
/** Folders read at once while listing, so a folder of many small folders lists quickly. */
const PARALLEL_FOLDER_READS = 16

/** How far one listing reads; the defaults are the header's. */
export interface ChatFolderListingLimits {
  readonly files: number
  readonly folders: number
  readonly entriesPerFolder: number
}

const HEADER_LIMITS: ChatFolderListingLimits = {
  files: CHAT_FOLDER_FILES_COUNT_LIMIT,
  folders: CHAT_FOLDER_FILES_FOLDER_LIMIT,
  entriesPerFolder: CHAT_FOLDER_FILES_ENTRIES_PER_FOLDER_LIMIT,
}

function isMissing(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

/** A hidden entry, such as `.DS_Store` or `.git`, is a tool's, not a file someone made. */
function isHidden(name: string) {
  return name.startsWith('.')
}

/**
 * The entries of `directory` that are not hidden, by name, among the first `limit` read, or none
 * when it is gone, and whether more were left unread. A streamed read stops at the limit, hidden
 * entries counted, so a folder of a million dot-files is not read to its end either: `readdir`
 * read every entry.
 */
async function entriesOf(directory: string, limit: number) {
  let read: { readonly entries: readonly BoundedDirectoryEntry[]; readonly truncated: boolean }
  try {
    read = await readDirectoryEntriesUpTo(directory, limit)
  } catch (error) {
    if (isMissing(error)) return { entries: [], truncated: false }
    throw error
  }
  return {
    entries: read.entries
      .filter((entry) => !isHidden(entry.name))
      .toSorted((left, right) => left.name.localeCompare(right.name)),
    truncated: read.truncated,
  }
}

/**
 * The files under `folder` as `/`-separated paths inside it, shallowest first and by name within a
 * folder, leaving hidden entries out. Reading stops once more than `limits.files` are found, after
 * `limits.folders` folders, and after `limits.entriesPerFolder` entries of one folder, so a huge
 * folder or a deep tree costs no more than the limits; `capped` then says the walk did not finish.
 * Symbolic links count as files and are not followed.
 */
async function walkChatFolder(folder: string, limits: ChatFolderListingLimits) {
  const path = platformPath()
  const files: string[] = []
  const pending: string[] = ['']
  let foldersRead = 0
  let truncated = false
  while (pending.length > 0 && files.length <= limits.files) {
    if (foldersRead >= limits.folders) {
      truncated = true
      break
    }
    const batch = pending.splice(0, Math.min(PARALLEL_FOLDER_READS, limits.folders - foldersRead))
    foldersRead += batch.length
    const listings = await Promise.all(
      batch.map(async (relative) => ({
        relative,
        ...(await entriesOf(path.join(folder, relative), limits.entriesPerFolder)),
      })),
    )
    for (const listing of listings) {
      if (listing.truncated) truncated = true
      for (const entry of listing.entries) {
        const entryPath = listing.relative === '' ? entry.name : `${listing.relative}/${entry.name}`
        if (entry.kind === 'directory') pending.push(entryPath)
        else files.push(entryPath)
      }
    }
  }
  const capped = truncated || files.length > limits.files
  return { files: files.slice(0, limits.files), capped }
}

function isFile(filePath: string) {
  return runPlatformEffect(
    FileSystem.FileSystem.use((fs) => fs.lstat(filePath)).pipe(
      Effect.map((info) => info.type !== 'Directory'),
      Effect.catchIf(
        (error) => isPlatformFailure(error, 'NotFound'),
        () => Effect.succeed(false),
      ),
    ),
  )
}

/**
 * The files in a Chat folder for the header's Files popover (ADR 0076): the copies of attached
 * files still in it apart from the rest, listed up to `CHAT_FOLDER_FILES_LIST_LIMIT` with the
 * copies first, and counted up to `CHAT_FOLDER_FILES_COUNT_LIMIT`. A walk the limits cut short
 * says how many files it found, as a lower bound (`fileCountCapped`).
 */
export async function listChatFolderFiles(
  folder: string,
  attachedFileNames: readonly string[],
  limits: ChatFolderListingLimits = HEADER_LIMITS,
) {
  const path = platformPath()
  const attached = [...new Set(attachedFileNames)]
  const present = await Promise.all(attached.map((name) => isFile(path.join(folder, name))))
  const addedByYou = attached.filter((_name, index) => present[index])
  const added = new Set(addedByYou)
  const walk = await walkChatFolder(folder, limits)
  const others = walk.files.filter((file) => !added.has(file))
  const listedAdded = addedByYou.slice(0, CHAT_FOLDER_FILES_LIST_LIMIT)
  const found = others.length + addedByYou.length
  const capped = walk.capped || found > limits.files
  return {
    addedByYou: listedAdded,
    madeHere: others.slice(0, CHAT_FOLDER_FILES_LIST_LIMIT - listedAdded.length),
    fileCount: Math.min(found, limits.files),
    fileCountCapped: capped,
  }
}
