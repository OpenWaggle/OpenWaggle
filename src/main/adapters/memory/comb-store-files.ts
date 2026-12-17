/**
 * Comb's file access inside one store folder. Every name Comb opens is a note ID with `.md`, or
 * one of OKF's reserved files, so no name reaches outside the folder; a symbolic link that leads
 * outside it is not followed (OKF 0.3 §3.2). Writes go to a hidden temporary file that is synced
 * and renamed into place, so a reader never sees half a file.
 */
import * as Effect from 'effect/Effect'
import { isNoteId, type NoteId } from '../../domain/memory/note'
import { isNotFound, withFileSystem } from '../../platform/platform-file-errors'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { realPathAsStored } from '../filesystem/real-path-as-stored'
import { readFileText, writeFileSynced } from '../platform-file-access'

const NOTE_FILE_EXTENSION = '.md'
/** Far above any note; a larger file in the folder is not one of Comb's. */
const MAX_FILE_BYTES = 1_048_576

export function noteFileName(id: NoteId) {
  return `${id}${NOTE_FILE_EXTENSION}`
}

function isInside(root: string, target: string) {
  const path = platformPath()
  const relative = path.relative(root, target)
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

/**
 * The text of `name` in the store whose real path is `root`; null when it is missing, is not a
 * regular file, is too large, or is a link that leads outside the store.
 */
export async function readStoreFile(root: string, name: string) {
  const file = platformPath().join(root, name)
  try {
    const link = await withFileSystem((fs) => fs.lstat(file))
    const isLink = link.type === 'SymbolicLink'
    if (isLink && !isInside(root, await runPlatformEffect(realPathAsStored(file)))) return null
    const target = isLink ? await withFileSystem((fs) => fs.stat(file)) : link
    if (target.type !== 'File' || Number(target.size) > MAX_FILE_BYTES) return null
    return await readFileText(file)
  } catch (error) {
    if (isNotFound(error)) return null
    throw error
  }
}

/** The IDs of the note files in the store, sorted; other names are not Comb's notes. */
export async function listNoteIds(root: string) {
  const entries = await withFileSystem((fs) => fs.readDirectoryEntries(root))
  const ids: NoteId[] = []
  for (const entry of entries) {
    if (!entry.name.endsWith(NOTE_FILE_EXTENSION)) continue
    const id = entry.name.slice(0, -NOTE_FILE_EXTENSION.length)
    if (isNoteId(id) && (entry.type === 'File' || entry.type === 'SymbolicLink')) ids.push(id)
  }
  return ids.sort()
}

/** Whether anything, a link or a folder included, stands at `name` in the store. */
export async function storeFileExists(root: string, name: string) {
  try {
    await withFileSystem((fs) => fs.lstat(platformPath().join(root, name)))
    return true
  } catch (error) {
    if (isNotFound(error)) return false
    throw error
  }
}

/** Writes `name` in the store through a hidden temporary file, synced, then renamed into place. */
export async function writeStoreFile(root: string, name: string, content: string) {
  const path = platformPath()
  const target = path.join(root, name)
  const temporary = path.join(root, `.${name}.${globalThis.crypto.randomUUID()}.tmp`)
  await withFileSystem((fs) =>
    writeFileSynced(temporary, content, {}).pipe(
      Effect.andThen(fs.rename(temporary, target)),
      Effect.onError(() => Effect.ignore(fs.remove(temporary, { force: true }))),
    ),
  )
}

/** Removes a note's file, or the link in its place; false when the store did not hold it. */
export async function removeStoreFile(root: string, name: string) {
  try {
    await withFileSystem((fs) => fs.remove(platformPath().join(root, name)))
    return true
  } catch (error) {
    if (isNotFound(error)) return false
    throw error
  }
}

/** The store folder's real path; null when it does not exist. */
export async function storeRoot(folder: string, create: boolean) {
  if (create) await withFileSystem((fs) => fs.makeDirectory(folder, { recursive: true }))
  try {
    const info = await withFileSystem((fs) => fs.stat(folder))
    if (info.type !== 'Directory') throw new Error(`${folder} is not a folder.`)
    return await runPlatformEffect(realPathAsStored(folder))
  } catch (error) {
    if (isNotFound(error)) return null
    throw error
  }
}

/** The folders directly inside `folder`, none when it does not exist. */
export async function listSubfolders(folder: string) {
  try {
    const entries = await withFileSystem((fs) => fs.readDirectoryEntries(folder))
    return entries
      .filter((entry) => entry.type === 'Directory' && !entry.name.startsWith('.'))
      .map((entry) => platformPath().join(folder, entry.name))
  } catch (error) {
    if (isNotFound(error)) return []
    throw error
  }
}
