/**
 * Comb's file access inside one store folder. Every name Comb opens is a note ID with `.md`, or
 * one of OKF's reserved files, so no name reaches outside the folder; a symbolic link that leads
 * outside it is not followed (OKF 0.3 §3.2). Writes go to a hidden temporary file that is synced
 * and renamed into place, so a reader never sees half a file.
 */
import { randomUUID } from 'node:crypto'
import {
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  unlink,
} from 'node:fs/promises'
import path from 'node:path'
import { isEnoent } from '@shared/utils/node-error'
import { isNoteId, type NoteId } from '../../domain/memory/note'

const NOTE_FILE_EXTENSION = '.md'
/** Far above any note; a larger file in the folder is not one of Comb's. */
const MAX_FILE_BYTES = 1_048_576

export function noteFileName(id: NoteId) {
  return `${id}${NOTE_FILE_EXTENSION}`
}

function isInside(root: string, target: string) {
  const relative = path.relative(root, target)
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

/**
 * The text of `name` in the store whose real path is `root`; null when it is missing, is not a
 * regular file, is too large, or is a link that leads outside the store.
 */
export async function readStoreFile(root: string, name: string) {
  const file = path.join(root, name)
  try {
    const link = await lstat(file)
    if (link.isSymbolicLink() && !isInside(root, await realpath(file))) return null
    const target = link.isSymbolicLink() ? await stat(file) : link
    if (!target.isFile() || target.size > MAX_FILE_BYTES) return null
    return await readFile(file, 'utf8')
  } catch (error) {
    if (isEnoent(error)) return null
    throw error
  }
}

/** The IDs of the note files in the store, sorted; other names are not Comb's notes. */
export async function listNoteIds(root: string) {
  const entries = await readdir(root, { withFileTypes: true })
  const ids: NoteId[] = []
  for (const entry of entries) {
    if (!entry.name.endsWith(NOTE_FILE_EXTENSION)) continue
    const id = entry.name.slice(0, -NOTE_FILE_EXTENSION.length)
    if (isNoteId(id) && (entry.isFile() || entry.isSymbolicLink())) ids.push(id)
  }
  return ids.sort()
}

/** Whether anything, a link or a folder included, stands at `name` in the store. */
export async function storeFileExists(root: string, name: string) {
  try {
    await lstat(path.join(root, name))
    return true
  } catch (error) {
    if (isEnoent(error)) return false
    throw error
  }
}

/** Writes `name` in the store through a hidden temporary file, synced, then renamed into place. */
export async function writeStoreFile(root: string, name: string, content: string) {
  const target = path.join(root, name)
  const temporary = path.join(root, `.${name}.${randomUUID()}.tmp`)
  try {
    const handle = await open(temporary, 'w')
    try {
      await handle.writeFile(content, 'utf8')
      await handle.sync()
    } finally {
      await handle.close()
    }
    await rename(temporary, target)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
}

/** Removes a note's file, or the link in its place; false when the store did not hold it. */
export async function removeStoreFile(root: string, name: string) {
  try {
    await unlink(path.join(root, name))
    return true
  } catch (error) {
    if (isEnoent(error)) return false
    throw error
  }
}

/** The store folder's real path; null when it does not exist. */
export async function storeRoot(folder: string, create: boolean) {
  if (create) await mkdir(folder, { recursive: true })
  try {
    const info = await stat(folder)
    if (!info.isDirectory()) throw new Error(`${folder} is not a folder.`)
    return await realpath(folder)
  } catch (error) {
    if (isEnoent(error)) return null
    throw error
  }
}

/** The folders directly inside `folder`, none when it does not exist. */
export async function listSubfolders(folder: string) {
  try {
    const entries = await readdir(folder, { withFileTypes: true })
    return entries
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => path.join(folder, entry.name))
  } catch (error) {
    if (isEnoent(error)) return []
    throw error
  }
}
