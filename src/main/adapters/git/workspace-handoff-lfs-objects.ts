import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import {
  holdsLfsObject,
  type LfsPointer,
  lfsObjectFile,
  lfsObjectsFolder,
  lfsPointersAmong,
} from './workspace-handoff-lfs'
import { regularFilesOf } from './workspace-handoff-tree-files'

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
  const temporary = path.join(path.dirname(into), TEMPORARY_FOLDER, `openwaggle-${randomUUID()}`)
  await Promise.all([
    mkdir(path.dirname(destination), { recursive: true }),
    mkdir(path.dirname(temporary), { recursive: true }),
  ])
  try {
    // A copy, never a link: the target's repository must not change with the source's.
    await copyFile(lfsObjectFile(from, pointer), temporary)
    await rename(temporary, destination)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
}

/**
 * Copies, from the LFS folder of the repository at `from` into the one of the repository at
 * `into`, the bytes of every LFS file in `trees` that `into` does not have and `from` does.
 * `trees` are read in `into`. An object neither has is left out: its file stays the pointer.
 */
export async function bringLfsObjects(input: {
  readonly from: string
  readonly into: string
  readonly trees: readonly string[]
}) {
  const source = await lfsObjectsFolder(input.from)
  if ((await stat(source).catch(() => null)) === null) return
  const target = await lfsObjectsFolder(input.into)
  if (path.resolve(source) === path.resolve(target)) return
  const files = await Promise.all(input.trees.map((tree) => regularFilesOf(input.into, tree)))
  const pointers = await lfsPointersAmong(
    input.into,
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
  // One at a time: each is the copy of a file that can be large.
  await needed.reduce(
    (done, pointer) => done.then(() => copyObject(source, target, pointer)),
    Promise.resolve(),
  )
}
