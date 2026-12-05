import { lstat, readdir } from 'node:fs/promises'
import path from 'node:path'

/** Where the header stops counting a Chat folder's files; it then says "more than". */
export const CHAT_FOLDER_FILES_COUNT_LIMIT = 1_000
/** The most files the header's Files popover lists; it says how many more there are. */
export const CHAT_FOLDER_FILES_LIST_LIMIT = 50
/** Folders read at once while listing, so a folder of many small folders lists quickly. */
const PARALLEL_FOLDER_READS = 16

function isMissing(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

/** The entries of `directory` by name, or none when it is gone. */
async function entriesOf(directory: string) {
  try {
    const entries = await readdir(directory, { withFileTypes: true })
    return entries.toSorted((left, right) => left.name.localeCompare(right.name))
  } catch (error) {
    if (isMissing(error)) return []
    throw error
  }
}

/** A hidden entry, such as `.DS_Store` or `.git`, is a tool's, not a file someone made. */
function isHidden(name: string) {
  return name.startsWith('.')
}

/**
 * The files under `folder` as `/`-separated paths inside it, shallowest first and by name within a
 * folder, leaving hidden entries out. Reading stops once more than `limit` are found, so a huge
 * folder costs no more than the limit. Symbolic links count as files and are not followed.
 */
async function walkChatFolder(folder: string, limit: number) {
  const files: string[] = []
  const pending: string[] = ['']
  while (pending.length > 0 && files.length <= limit) {
    const batch = pending.splice(0, PARALLEL_FOLDER_READS)
    const listings = await Promise.all(
      batch.map(async (relative) => ({
        relative,
        entries: await entriesOf(path.join(folder, relative)),
      })),
    )
    for (const { relative, entries } of listings) {
      for (const entry of entries) {
        if (isHidden(entry.name)) continue
        const entryPath = relative === '' ? entry.name : `${relative}/${entry.name}`
        if (entry.isDirectory()) pending.push(entryPath)
        else files.push(entryPath)
      }
    }
  }
  return { files: files.slice(0, limit), capped: files.length > limit }
}

async function isFile(filePath: string) {
  try {
    return !(await lstat(filePath)).isDirectory()
  } catch (error) {
    if (isMissing(error)) return false
    throw error
  }
}

/**
 * The files in a Chat folder for the header's Files popover (ADR 0076): the copies of attached
 * files still in it apart from the rest, listed up to `CHAT_FOLDER_FILES_LIST_LIMIT` with the
 * copies first, and counted up to `CHAT_FOLDER_FILES_COUNT_LIMIT`.
 */
export async function listChatFolderFiles(folder: string, attachedFileNames: readonly string[]) {
  const attached = [...new Set(attachedFileNames)]
  const present = await Promise.all(attached.map((name) => isFile(path.join(folder, name))))
  const addedByYou = attached.filter((_name, index) => present[index])
  const added = new Set(addedByYou)
  const walk = await walkChatFolder(folder, CHAT_FOLDER_FILES_COUNT_LIMIT)
  const others = walk.files.filter((file) => !added.has(file))
  const listedAdded = addedByYou.slice(0, CHAT_FOLDER_FILES_LIST_LIMIT)
  const capped = walk.capped || others.length + addedByYou.length > CHAT_FOLDER_FILES_COUNT_LIMIT
  return {
    addedByYou: listedAdded,
    madeHere: others.slice(0, CHAT_FOLDER_FILES_LIST_LIMIT - listedAdded.length),
    fileCount: capped ? CHAT_FOLDER_FILES_COUNT_LIMIT : others.length + addedByYou.length,
    fileCountCapped: capped,
  }
}
