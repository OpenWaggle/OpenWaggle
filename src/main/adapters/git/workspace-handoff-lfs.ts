import { platformPath } from '../../platform/platform-services'
import { runGit } from './run-git'
import { streamGit } from './stream-git'
import { writeCopies } from './workspace-handoff-byte-files'
import { filterOfEach } from './workspace-handoff-required-filters'
import {
  checkoutTop,
  checkOutFromTree,
  hashFiles,
  regularFilesOf,
} from './workspace-handoff-tree-files'
import { fileSizeBytes, withFileSystem } from '../../platform/platform-file-errors'

/*
 * Git LFS in a handoff. Git stores a pointer for a file kept with LFS, and LFS keeps the file's
 * bytes in the repository's `lfs` folder. When Git writes such a file, the LFS filter puts the
 * bytes in place of the pointer, and downloads them when the folder does not have them: in the
 * middle of an apply, from a server that may not answer.
 *
 * A handoff never lets that download start. Every Git command it writes files with runs with
 * `WITHOUT_LFS_DOWNLOADS`, under which LFS writes the pointer and reads nothing, and the
 * handoff then gives each file the bytes LFS keeps for it here ({@link writeLfsFiles}), which is
 * the copy LFS itself would have made. A file whose bytes are not here stays the pointer, as it
 * is in a checkout that never downloaded it.
 */

const LFS_FILTER = 'lfs'
/** LFS never writes a pointer this long, so a longer blob is not read to see whether it is one. */
const POINTER_MAX_BYTES = 1024
const POINTER_VERSION = 'version https://git-lfs.github.com/spec/v1\n'
const POINTER_ID = /^oid sha256:(?<id>[0-9a-f]{64})$/u
const POINTER_SIZE = /^size (?<size>\d+)$/u
const ID_FOLDER_LENGTH = 2

/** What an LFS pointer says: the name LFS keeps the bytes under, and how many they are. */
export interface LfsPointer {
  readonly id: string
  readonly size: number
}

/**
 * The pointer `text` is, or null. Only the plain form is read: a pointer written through an LFS
 * extension holds other bytes than the file's, which only that extension's program can turn back.
 */
export function parseLfsPointer(text: string) {
  if (!text.startsWith(POINTER_VERSION)) return null
  const lines = text.slice(POINTER_VERSION.length).split('\n')
  if (lines.length !== ['oid', 'size', ''].length || lines.at(-1) !== '') return null
  const id = POINTER_ID.exec(lines[0] ?? '')?.groups?.id
  const size = POINTER_SIZE.exec(lines[1] ?? '')?.groups?.size
  if (id === undefined || size === undefined) return null
  const pointer: LfsPointer = { id, size: Number(size) }
  return pointer
}

/**
 * Where the repository `cwd` is in (a checkout's folder, or a Git directory) keeps the bytes of
 * its LFS files: the `lfs` folder of its Git directory, which the worktrees of one repository
 * share, unless `lfs.storage` names another.
 */
export async function lfsObjectsFolder(cwd: string) {
  const [gitDir, storage] = await Promise.all([
    runGit(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']),
    runGit(cwd, ['config', '--get', 'lfs.storage']),
  ])
  if (gitDir.code !== 0) {
    throw new Error(`Finding a repository's Git LFS folder failed: ${gitDir.stderr.trim()}`)
  }
  const named = storage.code === 0 ? storage.stdout.trim() : ''
  return platformPath().join(
    platformPath().resolve(gitDir.stdout.trim(), named === '' ? 'lfs' : named),
    'objects',
  )
}

/** The file that holds the bytes `pointer` names, in the folder {@link lfsObjectsFolder} answers. */
export function lfsObjectFile(objectsFolder: string, pointer: Pick<LfsPointer, 'id'>) {
  const { id } = pointer
  return platformPath().join(
    objectsFolder,
    id.slice(0, ID_FOLDER_LENGTH),
    id.slice(ID_FOLDER_LENGTH, ID_FOLDER_LENGTH + ID_FOLDER_LENGTH),
    id,
  )
}

/** Whether `objectsFolder` holds the bytes `pointer` names, all of them. */
export async function holdsLfsObject(objectsFolder: string, pointer: LfsPointer) {
  const held = await withFileSystem((fs) => fs.stat(lfsObjectFile(objectsFolder, pointer))).catch(
    () => null,
  )
  return held !== null && held.type === 'File' && fileSizeBytes(held) === pointer.size
}

async function batch(cwd: string, format: readonly string[], blobs: readonly string[]) {
  const pieces: Uint8Array[] = []
  const read = await streamGit(cwd, ['cat-file', ...format], (chunk) => pieces.push(chunk), {
    input: `${blobs.join('\n')}\n`,
  })
  if (read.code !== 0) {
    throw new Error(`Reading what Git stores for a file failed: ${read.stderr.trim()}`)
  }
  return Buffer.concat(pieces)
}

/** The ones of `blobs` that are LFS pointers, each with what it says. */
export async function lfsPointersAmong(cwd: string, blobs: readonly string[]) {
  const pointers = new Map<string, LfsPointer>()
  const unique = [...new Set(blobs)]
  if (unique.length === 0) return pointers
  const sizes = (
    await batch(cwd, ['--batch-check=%(objectname) %(objecttype) %(objectsize)'], unique)
  )
    .toString('utf8')
    .split('\n')
  const small = unique.filter((blob) => {
    const [, type, size] = (sizes.find((line) => line.startsWith(`${blob} `)) ?? '').split(' ')
    return type === 'blob' && Number(size) < POINTER_MAX_BYTES
  })
  if (small.length === 0) return pointers
  // `<name> <type> <size>\n<bytes>\n` for each, in order.
  const contents = await batch(cwd, ['--batch'], small)
  let offset = 0
  for (const blob of small) {
    const headerEnd = contents.indexOf('\n', offset)
    const size = Number(contents.subarray(offset, headerEnd).toString('utf8').split(' ').at(-1))
    const start = headerEnd + 1
    const pointer = parseLfsPointer(contents.subarray(start, start + size).toString('utf8'))
    if (pointer) pointers.set(blob, pointer)
    offset = start + size + 1
  }
  return pointers
}

/** Whether the repository `workingPath` is in runs the LFS filter when Git writes a file. */
async function smudgesLfs(workingPath: string) {
  const configured = await runGit(workingPath, [
    'config',
    '--get-regexp',
    String.raw`^filter\.lfs\.(smudge|process)$`,
  ])
  return configured.code === 0 && configured.stdout.trim() !== ''
}

/** A file a handoff's Git command wrote: its path from the checkout's top and what Git stores. */
interface WrittenFile {
  readonly path: string
  readonly blob: string
}

/**
 * Gives the files among `written` that are kept with LFS their bytes, from the repository's own
 * `lfs` folder. A file is written only when the checkout runs the LFS filter for it, it holds
 * exactly the pointer Git stores, and the folder has every byte the pointer names. Answers the
 * files written, each with the pointer it held.
 */
export async function writeLfsFiles(workingPath: string, written: readonly WrittenFile[]) {
  const named = written.filter((file) => !file.path.includes('\n'))
  if (named.length === 0 || !(await smudgesLfs(workingPath))) return []
  const pointers = await lfsPointersAmong(
    workingPath,
    named.map((file) => file.blob),
  )
  const kept = named.filter((file) => pointers.has(file.blob))
  if (kept.length === 0) return []
  const [objects, filters, top] = await Promise.all([
    lfsObjectsFolder(workingPath),
    filterOfEach(
      workingPath,
      kept.map((file) => file.path),
    ),
    checkoutTop(workingPath),
  ])
  const candidates = (
    await Promise.all(
      kept.map(async (file) => {
        const pointer = pointers.get(file.blob)
        if (pointer === undefined || filters.get(file.path) !== LFS_FILTER) return null
        const onDisk = await withFileSystem((fs) =>
          fs.lstat(platformPath().join(top, file.path)),
        ).catch(() => null)
        // A file too long to be a pointer has its bytes, and is not read to see that.
        if (onDisk?.type !== 'File' || fileSizeBytes(onDisk) >= POINTER_MAX_BYTES) return null
        if (!(await holdsLfsObject(objects, pointer))) return null
        return { path: file.path, stored: file.blob, copyOf: lfsObjectFile(objects, pointer) }
      }),
    )
  ).filter((file) => file !== null)
  const asStored = await hashFiles(
    workingPath,
    candidates.map((file) => file.path),
    { raw: true },
  )
  const given = candidates.filter((file, index) => asStored[index] === file.stored)
  await writeCopies(workingPath, given)
  return given.map((file) => ({ path: file.path, blob: file.stored }))
}

/**
 * Makes the checkout's index read again the files {@link writeLfsFiles} gave their bytes, as LFS
 * does after it writes a file. An index that knows such a file with its pointer's size takes the
 * other size as proof of a change and never reads the file, so the file would show as modified.
 * Only for an index that holds, for each of `paths`, what the file was written from.
 */
export async function refreshIndexOf(workingPath: string, paths: readonly string[]) {
  if (paths.length === 0) return
  const refreshed = await runGit(
    await checkoutTop(workingPath),
    ['update-index', '-q', '--refresh', '-z', '--stdin'],
    { input: `${paths.join('\0')}\0` },
  )
  if (refreshed.code !== 0) {
    throw new Error(`Reading the files kept with Git LFS again failed: ${refreshed.stderr.trim()}`)
  }
}

/**
 * Writes `paths` as a checkout of `tree` writes them ({@link checkOutFromTree}), the files kept
 * with LFS with their bytes.
 */
export async function checkOutFilesFromTree(
  workingPath: string,
  tree: string,
  paths: readonly string[],
) {
  if (paths.length === 0) return
  await checkOutFromTree(workingPath, tree, paths)
  const stored = await regularFilesOf(workingPath, tree)
  await writeLfsFiles(
    workingPath,
    paths.flatMap((name) => {
      const file = stored.get(name)
      return file ? [{ path: name, blob: file.object }] : []
    }),
  )
}

/**
 * Gives every file kept with LFS in a checkout that a Git command has just written whole from
 * `tree`, into an index that holds `tree`, its bytes ({@link writeLfsFiles}).
 */
export async function writeLfsFilesOf(workingPath: string, tree: string) {
  if (!(await smudgesLfs(workingPath))) return
  const files = await regularFilesOf(workingPath, tree)
  const given = await writeLfsFiles(
    workingPath,
    [...files].map(([name, file]) => ({ path: name, blob: file.object })),
  )
  await refreshIndexOf(
    workingPath,
    given.map((file) => file.path),
  )
}
