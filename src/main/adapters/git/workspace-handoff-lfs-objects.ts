import { removeEmptyFolder } from './platform-files'
import { platformPath } from '../../platform/platform-services'
import {
  holdsLfsObject,
  type LfsPointer,
  lfsObjectFile,
  lfsObjectsFolder,
  lfsPointersAmong,
} from './workspace-handoff-lfs'
import { regularFilesOf } from './workspace-handoff-tree-files'
import { withFileSystem } from '../../platform/platform-file-errors'

/*
 * The worktrees of one repository share its `lfs` folder, so a project's LFS files have their
 * bytes wherever a handoff writes them. A submodule's repository in the target is another one
 * than the source's, with an `lfs` folder of its own, and the bytes of an edited or a new LFS
 * file are nowhere but in the source's: no server has them yet. A handoff copies them over.
 */

const TEMPORARY_FOLDER = 'tmp'

/** Copies one object under a name of ours in LFS's own temporary folder, then moves it in place. */
async function copyObject(from: string, into: string, pointer: LfsPointer) {
  const destination = lfsObjectFile(into, pointer)
  const temporary = platformPath().join(
    platformPath().dirname(into),
    TEMPORARY_FOLDER,
    `openwaggle-${globalThis.crypto.randomUUID()}`,
  )
  await Promise.all([
    withFileSystem((fs) =>
      fs.makeDirectory(platformPath().dirname(destination), { recursive: true }),
    ),
    withFileSystem((fs) =>
      fs.makeDirectory(platformPath().dirname(temporary), { recursive: true }),
    ),
  ])
  try {
    // A copy, never a link: the target's repository must not change with the source's.
    await withFileSystem((fs) => fs.copyFile(lfsObjectFile(from, pointer), temporary))
    await withFileSystem((fs) => fs.rename(temporary, destination))
  } catch (error) {
    await withFileSystem((fs) => fs.remove(temporary, { force: true }))
    throw error
  }
}

interface LfsObjectsBetween {
  /** A repository that has the objects: a checkout's folder, or a Git directory. */
  readonly from: string
  /** The repository that gets them. */
  readonly into: string
  /** The trees whose LFS files are meant, read in `from`. */
  readonly trees: readonly string[]
}

/**
 * The LFS objects of the files in `trees` that the repository at `into` does not have and the
 * one at `from` does, with the LFS folder of each. An object neither has is left out.
 */
export async function lfsObjectsToBring(input: LfsObjectsBetween) {
  const [source, target] = await Promise.all([
    lfsObjectsFolder(input.from),
    lfsObjectsFolder(input.into),
  ])
  const none: readonly LfsPointer[] = []
  const sameFolder = platformPath().resolve(source) === platformPath().resolve(target)
  if (sameFolder || (await withFileSystem((fs) => fs.stat(source)).catch(() => null)) === null) {
    return { source, target, needed: none }
  }
  const files = await Promise.all(input.trees.map((tree) => regularFilesOf(input.from, tree)))
  const pointers = await lfsPointersAmong(
    input.from,
    files.flatMap((tree) => [...tree.values()].map((file) => file.object)),
  )
  const byId = new Map([...pointers.values()].map((pointer) => [pointer.id, pointer]))
  const needed = (
    await Promise.all(
      [...byId.values()].map(async (pointer) => {
        const [here, there] = await Promise.all([
          holdsLfsObject(target, pointer),
          holdsLfsObject(source, pointer),
        ])
        return !here && there ? pointer : null
      }),
    )
  ).filter((pointer) => pointer !== null)
  return { source, target, needed }
}

/**
 * Copies, from the LFS folder of the repository at `from` into the one of the repository at
 * `into`, the bytes of every LFS file in `trees` that `into` does not have and `from` does. A
 * file whose bytes neither has stays the pointer.
 */
export async function bringLfsObjects(input: LfsObjectsBetween) {
  const { source, target, needed } = await lfsObjectsToBring(input)
  // One at a time: each is the copy of a file that can be large.
  await needed.reduce(
    (done, pointer) => done.then(() => copyObject(source, target, pointer)),
    Promise.resolve(),
  )
}

/** The name LFS keeps an object under: nothing else is ever made into a path here. */
const OBJECT_NAME = /^[0-9a-f]{64}$/u

function removeIfEmpty(folder: string) {
  return withFileSystem((fs) => removeEmptyFolder(fs, folder)).then(
    () => true,
    () => false,
  )
}

/**
 * Removes the objects named `names` from the LFS folder of the repository at `repository`, and
 * each folder LFS keeps them in that then holds nothing. An object that is not there is passed.
 */
export async function removeLfsObjects(repository: string, names: readonly string[]) {
  const objects = await lfsObjectsFolder(repository)
  const files = names
    .filter((name) => OBJECT_NAME.test(name))
    .map((name) => lfsObjectFile(objects, { id: name }))
  await Promise.all(files.map((file) => withFileSystem((fs) => fs.remove(file, { force: true }))))
  // `objects/ab/cd/<name>`: the two folders above each file, the inner one first.
  const inner = [...new Set(files.map((file) => platformPath().dirname(file)))]
  await Promise.all(inner.map(removeIfEmpty))
  await Promise.all(
    [...new Set(inner.map((folder) => platformPath().dirname(folder)))].map(removeIfEmpty),
  )
}
