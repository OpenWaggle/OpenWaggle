import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { chmod, copyFile, lstat, mkdir, readdir, rename, rm, stat, symlink } from 'node:fs/promises'
import path from 'node:path'
import { finished } from 'node:stream/promises'
import { runGit } from './run-git'
import { streamGitInto } from './stream-git'
import { makesLinks } from './workspace-handoff-disk-entries'
import { checkoutTop, hashFiles, regularFilesOf, treeChanges } from './workspace-handoff-tree-files'

/*
 * A handoff gives some files bytes that no checkout writes: a file as the source held it on disk.
 * The bytes are read out of Git into a new file and that file is moved onto the path, so the path
 * holds the old bytes or the new ones and never half of either.
 *
 * The new file is made inside the checkout's own Git directory, not among the person's files.
 * `git unpack-file` made it in the checkout's top folder, as `.merge_file_XXXXXX`, and an app
 * that stopped before the move left it there for the person to find.
 */

const SCRATCH_FOLDER = 'openwaggle-handoff-bytes'
const PERMISSION_BITS = 0o7777
const DEFAULT_PERMISSIONS = 0o644
const EXECUTE_BITS = 0o111
const READ_BITS = 0o444
/** A read bit is two places above the execute bit of the same owner, group or other. */
const READ_TO_EXECUTE = 2
/** What `git unpack-file` named its file, in the top folder. */
const UNPACKED_FILE = /^\.merge_file_[A-Za-z0-9]{6}$/u
/** What a file is named beside its path when the Git directory is on another disk. */
const BESIDE_PREFIX = '.openwaggle-handoff-'
const BESIDE_SUFFIX = '.tmp'
const BESIDE_FILE = /^\.openwaggle-handoff-[0-9a-f-]{36}\.tmp$/u

async function scratchFolderOf(workingPath: string) {
  const gitDir = await runGit(workingPath, ['rev-parse', '--absolute-git-dir'])
  if (gitDir.code !== 0) {
    throw new Error(`Finding the Git directory of a checkout failed: ${gitDir.stderr.trim()}`)
  }
  return path.join(gitDir.stdout.trim(), SCRATCH_FOLDER)
}

/** Why the scratch file could not be written, in the system's words; null when it could. */
function writeFailure(closed: Promise<void>) {
  return closed.then(
    () => null,
    (error: unknown) => {
      if (!(error instanceof Error)) return String(error)
      // A stream that was only cut off has no word of its own: Git's failure is the cause then.
      const isCutOff = 'code' in error && error.code === 'ERR_STREAM_PREMATURE_CLOSE'
      return isCutOff ? null : error.message
    },
  )
}

/**
 * Writes the bytes of `blob`, as Git stores them, to a new file in `folder`, and answers it. Git's
 * output goes into the file as a stream, which pauses Git while the disk catches up, so a large
 * file is never held in memory whole.
 *
 * A file that cannot be written (a full disk) closes the stream, and Git, still writing, then
 * fails for the closed stream with nothing to say. The file's failure is the cause, so it is
 * read first and is what the person is told.
 */
async function blobToScratch(top: string, folder: string, blob: string) {
  const scratch = path.join(folder, randomUUID())
  const file = createWriteStream(scratch, { flags: 'wx' })
  const closed = finished(file)
  // A failure is read where the file is closed, below; until then it must not go unheard.
  closed.catch(() => undefined)
  const read = await streamGitInto(top, ['cat-file', 'blob', blob], file)
  // Git has ended, so nothing more is written: a file still open is closed here.
  if (read.code !== 0) file.destroy()
  const unwritten = await writeFailure(closed)
  if (unwritten !== null) {
    throw new Error(`Writing a file's bytes into the Git directory failed: ${unwritten}`)
  }
  if (read.code !== 0) {
    throw new Error(
      `Reading a file's bytes failed: ${read.stderr.trim() || 'Git returned an error.'}`,
    )
  }
  return scratch
}

function isAnotherDisk(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === 'EXDEV'
}

/**
 * Moves `scratch` onto `destination`. A Git directory on another disk than its checkout (a
 * linked worktree can be) cannot be moved from: the bytes are then copied to a file beside the
 * destination, under a name of ours, and that one is moved.
 */
async function moveOnto(scratch: string, destination: string) {
  try {
    await rename(scratch, destination)
  } catch (error) {
    if (!isAnotherDisk(error)) throw error
    const beside = path.join(
      path.dirname(destination),
      `${BESIDE_PREFIX}${randomUUID()}${BESIDE_SUFFIX}`,
    )
    try {
      await copyFile(scratch, beside)
      await chmod(beside, (await stat(scratch)).mode & PERMISSION_BITS)
      await rename(beside, destination)
    } catch (failure) {
      await rm(beside, { force: true })
      throw failure
    }
  }
}

/**
 * A file to write, by its path from the checkout's top: the bytes of a blob, or of another file.
 * `kind` says what the path is to be when that is not what it is now.
 */
type ByteSource = (
  | { readonly path: string; readonly blob: string }
  | { readonly path: string; readonly copyOf: string }
) & { readonly kind?: FileKind }

/** What a handoff makes of a path: a plain file, an executable one, or a symbolic link. */
export type FileKind = 'plain' | 'executable' | 'link'

/**
 * The permissions a new file at `destination` gets: the ones the file there has, with the
 * executable bits `kind` asks for, set where the file can be read as Git sets them.
 */
async function permissionsFor(destination: string, kind: FileKind | undefined) {
  if (kind === undefined) return (await stat(destination)).mode & PERMISSION_BITS
  const there = await lstat(destination).catch(() => null)
  const bits = there?.isFile() ? there.mode & PERMISSION_BITS : DEFAULT_PERMISSIONS
  const withoutExecute = bits & ~EXECUTE_BITS
  return kind === 'executable'
    ? withoutExecute | ((bits & READ_BITS) >> READ_TO_EXECUTE)
    : withoutExecute
}

/** Puts a symbolic link with the text of `blob` at `destination`, in place of what is there. */
async function writeLink(top: string, folder: string, blob: string, destination: string) {
  const text = await runGit(top, ['cat-file', 'blob', blob])
  if (text.code !== 0) throw new Error(`Reading a link's text failed: ${text.stderr.trim()}`)
  const scratch = path.join(folder, randomUUID())
  await symlink(text.stdout, scratch)
  try {
    await rename(scratch, destination)
  } catch (error) {
    if (!isAnotherDisk(error)) throw error
    // A link cannot be copied across disks; this one is made in place.
    await rm(destination, { force: true })
    await symlink(text.stdout, destination)
  }
}

/** Gives each of `files` its bytes, through a new file moved onto its path, and keeps its mode. */
async function writeThroughScratch(workingPath: string, files: readonly ByteSource[]) {
  if (files.length === 0) return
  const [top, folder] = await Promise.all([checkoutTop(workingPath), scratchFolderOf(workingPath)])
  await mkdir(folder, { recursive: true })
  const fill = async (file: ByteSource) => {
    if (!('copyOf' in file)) return blobToScratch(top, folder, file.blob)
    const scratch = path.join(folder, randomUUID())
    await copyFile(file.copyOf, scratch)
    return scratch
  }
  // A checkout that makes no links holds one as a plain file with the link's text.
  const links = files.some((file) => file.kind === 'link') && (await makesLinks(workingPath))
  const write = async (given: ByteSource) => {
    const file: ByteSource = given.kind === 'link' && !links ? { ...given, kind: 'plain' } : given
    const destination = path.join(top, file.path)
    if (file.kind === 'link' && 'blob' in file) {
      await writeLink(top, folder, file.blob, destination)
      return
    }
    const scratch = await fill(file)
    await chmod(scratch, await permissionsFor(destination, file.kind))
    await moveOnto(scratch, destination)
  }
  try {
    // One at a time: each is a Git child, or the copy of a file that can be large.
    await files.reduce((done, file) => done.then(() => write(file)), Promise.resolve())
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

/** Gives each of `files`, paths from the checkout's top, the bytes of its blob and keeps its mode. */
export function writeBlobs(
  workingPath: string,
  files: readonly { readonly path: string; readonly blob: string; readonly kind?: FileKind }[],
) {
  return writeThroughScratch(workingPath, files)
}

/** Gives each of `files`, paths from the checkout's top, the bytes of another file. */
export function writeCopies(
  workingPath: string,
  files: readonly { readonly path: string; readonly copyOf: string }[],
) {
  return writeThroughScratch(workingPath, files)
}

/** The folders, from the checkout's top, a handoff's byte files can have been left in. */
function foldersOf(paths: readonly string[]) {
  return [...new Set(['.', ...paths.map((name) => path.posix.dirname(name))])]
}

/**
 * Removes what a byte write that never finished left behind: the scratch folder in the Git
 * directory, and among the person's files a file of ours. One of those is removed only when it
 * can be nothing else: it has the name such a file gets, where it gets it, no tree of the
 * handoff has a file of that name, and its bytes are those of a file the snapshot keeps.
 */
export async function removeLeftoverByteFiles(input: {
  readonly projectPath: string
  readonly workingPath: string
  readonly snapshotRef: string
}) {
  const { projectPath, workingPath, snapshotRef } = input
  await rm(await scratchFolderOf(workingPath), { recursive: true, force: true })
  const kept = await runGit(projectPath, ['rev-parse', '--verify', '--quiet', `${snapshotRef}^2`])
  if (kept.code !== 0) return
  const [files, changes, top] = await Promise.all([
    regularFilesOf(projectPath, `${snapshotRef}^2`),
    treeChanges(projectPath, `${snapshotRef}^^`, `${snapshotRef}^2`),
    checkoutTop(workingPath),
  ])
  const folders = foldersOf(changes.map((change) => change.path))
  const listed = await Promise.all(
    folders.map((folder) => readdir(path.join(top, folder)).catch(() => [])),
  )
  const candidates = folders.flatMap((folder, index) =>
    (listed[index] ?? [])
      .filter((name) => BESIDE_FILE.test(name) || (folder === '.' && UNPACKED_FILE.test(name)))
      .map((name) => path.posix.join(folder, name))
      .filter((name) => !files.has(name)),
  )
  if (candidates.length === 0) return
  const bytes = new Set([...files.values()].map((file) => file.object))
  const onDisk = await hashFiles(workingPath, candidates, { raw: true })
  await Promise.all(
    candidates
      .filter((_name, index) => bytes.has(onDisk[index] ?? ''))
      .map((name) => rm(path.join(top, name), { force: true })),
  )
}
