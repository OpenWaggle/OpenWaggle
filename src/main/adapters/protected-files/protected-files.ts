/**
 * Open flags, descriptors and stat fields Effect's FileSystem does not express (ADR 0083), for
 * code that must not follow a link swapped in after it checked a path: a directory pinned by
 * `O_DIRECTORY | O_NOFOLLOW`, a regular file opened `O_NOFOLLOW | O_NONBLOCK` (a FIFO cannot block
 * it), a file created only where nothing is yet (`O_CREAT | O_EXCL | O_NOFOLLOW`) whose descriptor
 * outlives its name, a descriptor handed to a child as one of its stdio or to a stream that takes
 * it over, and the change time, birth time and fractional modification time that tell one version
 * of a file from the next.
 * Everything else goes through FileSystem.
 */
import { closeSync, constants, openSync, type Stats } from 'node:fs'
import fs, { type FileHandle } from 'node:fs/promises'

/** What a descriptor or a path reports about the file, in the numbers Node's own stat uses. */
export interface ProtectedFileStatus {
  readonly kind: 'file' | 'directory' | 'symbolic-link' | 'other'
  readonly device: number
  readonly inode: number
  readonly mode: number
  readonly uid: number
  readonly size: number
  readonly modifiedMs: number
  readonly changedMs: number
}

/** Device, inode and birth time exactly as Node's bigint stat reports them, to store and compare. */
export interface ProtectedFileExactIdentity {
  readonly device: bigint
  readonly inode: bigint
  readonly birthtimeNs: bigint
}

/** A path's exact identity, with what kind of entry it names (a link is not followed). */
export interface ProtectedLinkExactIdentity extends ProtectedFileExactIdentity {
  readonly kind: ProtectedFileStatus['kind']
}

function kindOf(stats: Pick<Stats, 'isFile' | 'isDirectory' | 'isSymbolicLink'>) {
  const kind: ProtectedFileStatus['kind'] = stats.isFile()
    ? 'file'
    : stats.isDirectory()
      ? 'directory'
      : stats.isSymbolicLink()
        ? 'symbolic-link'
        : 'other'
  return kind
}

function statusOf(stats: Stats) {
  const status: ProtectedFileStatus = {
    kind: kindOf(stats),
    device: stats.dev,
    inode: stats.ino,
    mode: stats.mode,
    uid: stats.uid,
    size: stats.size,
    modifiedMs: stats.mtimeMs,
    changedMs: stats.ctimeMs,
  }
  return status
}

/** An open descriptor; close it when done. */
export interface ProtectedFileHandle {
  readonly descriptor: number
  readonly status: () => Promise<ProtectedFileStatus>
  readonly exactIdentity: () => Promise<ProtectedFileExactIdentity>
  readonly chmod: (mode: number) => Promise<void>
  /** Reads into `buffer` at `offset` from file `position`; resolves with the bytes read. */
  readonly read: (
    buffer: Uint8Array,
    offset: number,
    length: number,
    position: number,
  ) => Promise<number>
  readonly close: () => Promise<void>
}

function protectedHandle(handle: FileHandle) {
  const opened: ProtectedFileHandle = {
    descriptor: handle.fd,
    status: async () => statusOf(await handle.stat()),
    exactIdentity: async () => {
      const stats = await handle.stat({ bigint: true })
      return { device: stats.dev, inode: stats.ino, birthtimeNs: stats.birthtimeNs }
    },
    chmod: (mode) => handle.chmod(mode),
    read: async (buffer, offset, length, position) =>
      (await handle.read(buffer, offset, length, position)).bytesRead,
    close: () => handle.close(),
  }
  return opened
}

/** Whether this system can open a directory without following a link (`O_DIRECTORY`, `O_NOFOLLOW`). */
export function pinnedDirectoriesSupported() {
  return constants.O_DIRECTORY !== undefined && constants.O_NOFOLLOW !== undefined
}

/**
 * Opens `path` as a directory, refusing a symbolic link in its last component, so later checks
 * read the directory that was opened even if the path is swapped.
 */
export async function openPinnedDirectory(path: string) {
  const flags = constants.O_RDONLY | (constants.O_DIRECTORY ?? 0) | (constants.O_NOFOLLOW ?? 0)
  return protectedHandle(await fs.open(path, flags))
}

/**
 * Opens `path` to read without following a link in its last component and without blocking on a
 * FIFO or device; check `status().kind` before reading.
 */
export async function openGuardedFile(path: string) {
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
  return protectedHandle(await fs.open(path, flags))
}

/** Opens `path` to read, for a descriptor a child process takes as one of its stdio. */
export async function openReadDescriptor(path: string) {
  return protectedHandle(await fs.open(path, 'r'))
}

/**
 * Opens `path` and hands over its bare descriptor, for a stream that takes the descriptor over and
 * closes it when destroyed (a terminal device's tty stream). Synchronous, as a stream is built
 * from it at once; close it with `closeDescriptor` if no stream takes it.
 */
export function openOwnedDescriptor(path: string, access: 'read' | 'write') {
  return openSync(path, access === 'read' ? 'r' : 'w')
}

/** Closes a descriptor `openOwnedDescriptor` gave that no stream took over. */
export function closeDescriptor(descriptor: number) {
  closeSync(descriptor)
}

/**
 * The status of the file `path` names, through a link. Its modification and change times keep
 * Node's fraction of a millisecond, which Effect's whole-millisecond `File.Info` drops: a cache
 * keyed on them sees a rewrite within the same millisecond.
 */
export async function fileStatus(path: string) {
  return statusOf(await fs.stat(path))
}

/** The status of `path` itself, not of a link's target. */
export async function linkStatus(path: string) {
  return statusOf(await fs.lstat(path))
}

/**
 * The exact identity of `path` itself, not of a link's target, without opening it: reading it
 * needs no permission on the entry, only on the folders above it.
 */
export async function linkExactIdentity(path: string) {
  const stats = await fs.lstat(path, { bigint: true })
  const identity: ProtectedLinkExactIdentity = {
    kind: kindOf(stats),
    device: stats.dev,
    inode: stats.ino,
    birthtimeNs: stats.birthtimeNs,
  }
  return identity
}
