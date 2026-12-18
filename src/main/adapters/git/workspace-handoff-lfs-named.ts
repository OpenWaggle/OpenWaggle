import { runGit } from './run-git'
import { streamGit } from './stream-git'
import { lfsObjectFile, lfsObjectsFolder } from './workspace-handoff-lfs'
import { fileSizeBytes, withFileSystem } from '../../platform/platform-file-errors'

/*
 * An LFS object a handoff copied into a repository is removed when the handoff is taken back.
 * By then something of the person's can name it: a stash, a commit on another branch, a commit
 * the reflog still reaches, a file staged in another worktree. Each of them holds the object's
 * pointer and not its bytes, so removing the object would leave that work without them.
 *
 * Git stores a pointer as a blob, and the plain pointer to an object is one text, so it is one
 * blob. The object is still named when that blob is reachable from anything the repository
 * keeps.
 */

const POINTER_VERSION = 'version https://git-lfs.github.com/spec/v1'
/** Everything a repository keeps: its refs (a stash is one), its reflogs and every index. */
const EVERYTHING_KEPT = ['rev-list', '--all', '--reflog', '--indexed-objects', '--objects']

/** The blob Git stores for the plain pointer to the object `name` of `size` bytes. */
async function pointerBlob(repository: string, name: string, size: number) {
  const hashed = await runGit(repository, ['hash-object', '-t', 'blob', '--stdin'], {
    input: `${POINTER_VERSION}\noid sha256:${name}\nsize ${String(size)}\n`,
  })
  if (hashed.code !== 0) throw new Error(`Naming an LFS pointer failed: ${hashed.stderr.trim()}`)
  return hashed.stdout.trim()
}

/** The first word of each line of output that arrives in pieces. */
function firstWords(onWord: (word: string) => void) {
  // One byte is one character, so a piece that ends inside a line cuts no character.
  const decoder = new TextDecoder('latin1')
  let pending = ''
  return (chunk: Uint8Array) => {
    const lines = (pending + decoder.decode(chunk)).split('\n')
    pending = lines.pop() ?? ''
    for (const line of lines) onWord(line.split(' ', 1)[0] ?? '')
  }
}

/**
 * The ones of the LFS objects `names`, which the repository at `repository` holds, that a
 * pointer still names there: from a ref, a stash, a commit a reflog reaches, or an index. Throws
 * when the repository cannot be read, and the caller then removes nothing.
 */
export async function lfsObjectsStillNamed(repository: string, names: readonly string[]) {
  const objects = await lfsObjectsFolder(repository)
  const held = (
    await Promise.all(
      names.map(async (name) => {
        const file = await withFileSystem((fs) =>
          fs.stat(lfsObjectFile(objects, { id: name })),
        ).catch(() => null)
        return file?.type === 'File'
          ? ([await pointerBlob(repository, name, fileSizeBytes(file)), name] as const)
          : null
      }),
    )
  ).filter((entry) => entry !== null)
  const byPointer = new Map(held)
  const named = new Set<string>()
  if (byPointer.size === 0) return named
  const listed = await streamGit(
    repository,
    EVERYTHING_KEPT,
    firstWords((object) => {
      const name = byPointer.get(object)
      if (name !== undefined) named.add(name)
    }),
  )
  if (listed.code !== 0) {
    throw new Error(`Reading what a repository still names failed: ${listed.stderr.trim()}`)
  }
  return named
}
