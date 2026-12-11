import { createHash } from 'node:crypto'
import { lstat, readlink, rm, rmdir } from 'node:fs/promises'
import path from 'node:path'
import { runGit } from './run-git'
import { holdsLinksAsFiles } from './workspace-handoff-symlink-files'
import { checkOutFilesFromTree } from './workspace-handoff-lfs'
import {
  checkoutTop,
  hashFiles,
  SYMLINK_MODE,
  type TreeChange,
  treeChanges,
} from './workspace-handoff-tree-files'

/*
 * Takes back a worktree apply that Git stopped halfway, one path at a time. `git apply` in
 * reverse cannot: it writes a patch only when every file it names holds what the patch expects,
 * and after a half-written apply some do and some do not. So each path the apply set out to
 * change is looked at on its own. One that holds exactly what the handoff wrote, by content and
 * by kind, or where nothing is left, is put back as the target had it. Any other path is left as
 * it is: the apply never reached it, or someone has written it since.
 */

const GITLINK_MODE = '160000'
const EXECUTABLE_MODE = '100755'
const OWNER_EXECUTE_BIT = 0o100
const SHA256_HEX_LENGTH = 64
const ATTRIBUTES_FILE = '.gitattributes'

type Stats = Awaited<ReturnType<typeof lstat>>

/** The object Git stores for `bytes`, in the repository's hash, as the id `like` is. */
function blobId(bytes: Buffer, like: string) {
  return createHash(like.length === SHA256_HEX_LENGTH ? 'sha256' : 'sha1')
    .update(`blob ${String(bytes.length)}\0`)
    .update(bytes)
    .digest('hex')
}

/**
 * How one changed path is compared with what the handoff wrote there: it is gone, it is hashed
 * through the checkout's filters or as it is, its link text is hashed, or it is another kind.
 */
function reading(
  change: TreeChange,
  stats: Stats | 'absent' | 'blocked' | 'unreadable',
  checkout: { readonly linksAsFiles: boolean; readonly tracksExecutable: boolean },
) {
  // Git removes every file a patch changes before it writes the first one, so a changed file
  // can be gone too. Putting a path back where nothing is discards nothing.
  if (stats === 'absent') return 'absent'
  // A file sits where a folder of the path was: putting the path back would unlink it.
  if (stats === 'blocked') return 'blocked'
  if (stats === 'unreadable') return 'differs'
  if (change.status === 'D' || change.path.includes('\n')) return 'differs'
  if (change.newMode === SYMLINK_MODE) {
    if (stats.isSymbolicLink()) return 'link'
    return checkout.linksAsFiles && stats.isFile() ? 'raw' : 'differs'
  }
  if (!stats.isFile()) return 'differs'
  const executable = (Number(stats.mode) & OWNER_EXECUTE_BIT) !== 0
  const sameKind = !checkout.tracksExecutable || executable === (change.newMode === EXECUTABLE_MODE)
  return sameKind ? 'filtered' : 'differs'
}

async function tracksExecutableBit(workingPath: string) {
  const fileMode = await runGit(workingPath, ['config', '--type=bool', '--get', 'core.fileMode'])
  return !(fileMode.code === 0 && fileMode.stdout.trim() === 'false')
}

/**
 * What is at a path: its stats, nothing (`absent`), a file where one of its folders should be
 * (`blocked`), or something that cannot be read, which is left as it is.
 */
async function statsOf(top: string, relativePath: string) {
  try {
    return await lstat(path.join(top, relativePath))
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? error.code : undefined
    if (code === 'ENOENT') return 'absent'
    if (code === 'ENOTDIR') return 'blocked'
    return 'unreadable'
  }
}

/**
 * A path a file was in the way of, now that the undo removed its own added files: put back when
 * nothing is there any more. The file was one of the undo's own then; a file of the person's is
 * still there, and the path is left as it is.
 */
async function unblocked(top: string, changes: readonly TreeChange[]) {
  const now = await Promise.all(changes.map((change) => statsOf(top, change.path)))
  return changes.filter((_change, index) => now[index] === 'absent')
}

/** The changes whose path holds, on disk, exactly what the handoff wrote there. */
async function changesStillAsWritten(workingPath: string, changes: readonly TreeChange[]) {
  const [top, linksAsFiles, tracksExecutable] = await Promise.all([
    checkoutTop(workingPath),
    holdsLinksAsFiles(workingPath),
    tracksExecutableBit(workingPath),
  ])
  const readings = await Promise.all(
    changes.map(async (change) =>
      reading(change, await statsOf(top, change.path), { linksAsFiles, tracksExecutable }),
    ),
  )
  const read = (wanted: ReturnType<typeof reading>) =>
    changes.filter((_change, index) => readings[index] === wanted)
  const pathsOf = (of: readonly TreeChange[]) => of.map((change) => change.path)
  const [filtered, raw, links] = await Promise.all([
    hashFiles(workingPath, pathsOf(read('filtered')), { raw: false }),
    hashFiles(workingPath, pathsOf(read('raw')), { raw: true }),
    Promise.all(
      read('link').map(async (change) =>
        blobId(Buffer.from(await readlink(path.join(top, change.path))), change.newObject),
      ),
    ),
  ])
  const matching = (of: readonly TreeChange[], objects: readonly string[]) =>
    of.filter((change, index) => objects[index] === change.newObject)
  return {
    top,
    // An added path has nothing to put back; the rest are read again once added files are gone.
    blocked: read('blocked').filter((change) => change.status !== 'A'),
    written: [
      ...read('absent'),
      ...matching(read('filtered'), filtered),
      ...matching(read('raw'), raw),
      ...matching(read('link'), links),
    ],
  }
}

/** Removes a file and the folders it leaves empty, as `git apply` does. */
async function removeWithEmptyFolders(top: string, relativePath: string) {
  await rm(path.join(top, relativePath), { force: true })
  let folder = path.dirname(relativePath)
  while (folder !== '.' && folder !== path.sep) {
    const removed = await rmdir(path.join(top, folder)).then(
      () => true,
      () => false,
    )
    if (!removed) return
    folder = path.dirname(folder)
  }
}

function isAttributesFile(change: TreeChange) {
  return path.posix.basename(change.path) === ATTRIBUTES_FILE
}

/**
 * Puts back, path by path, what a worktree apply from tree `before` to tree `written` left on
 * disk. A submodule's folder is not touched here; its own undo takes it back.
 */
export async function undoWrittenPaths(input: {
  readonly projectPath: string
  readonly workingPath: string
  readonly before: string
  readonly written: string
}) {
  const changes = (await treeChanges(input.projectPath, input.before, input.written)).filter(
    (change) => change.oldMode !== GITLINK_MODE && change.newMode !== GITLINK_MODE,
  )
  if (changes.length === 0) return
  const { top, blocked, written } = await changesStillAsWritten(input.workingPath, changes)
  // The files the handoff added go first: one may sit where a folder it removed has to return.
  await Promise.all(
    written
      .filter((change) => change.status === 'A')
      .map((change) => removeWithEmptyFolders(top, change.path)),
  )
  const restored = [
    ...written.filter((change) => change.status !== 'A'),
    ...(await unblocked(top, blocked)),
  ]
  const pathsOf = (of: readonly TreeChange[]) => of.map((change) => change.path)
  // A .gitattributes first, so the files after it are written under the rules that come back.
  await checkOutFilesFromTree(
    input.workingPath,
    input.before,
    pathsOf(restored.filter(isAttributesFile)),
  )
  await checkOutFilesFromTree(
    input.workingPath,
    input.before,
    pathsOf(restored.filter((change) => !isAttributesFile(change))),
  )
}
