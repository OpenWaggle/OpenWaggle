/**
 * Files this process creates for itself and keeps open (ADR 0083): created only where nothing is
 * yet, not even a link (`O_CREAT | O_EXCL | O_NOFOLLOW`), read and written by position, flushed,
 * and kept as a descriptor that can outlive its name or be handed to a child as one of its stdio.
 * Effect's FileSystem opens a file only for the life of a scope and never shows its descriptor.
 */
import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import type { ProtectedFileExactIdentity } from './protected-files'

/** A file this process created, open to read and write; close it when done. */
export interface ExclusiveFileHandle {
  readonly descriptor: number
  /** Reads into `buffer` at `offset` from file `position`; resolves with the bytes read. */
  readonly read: (
    buffer: Uint8Array,
    offset: number,
    length: number,
    position: number,
  ) => Promise<number>
  /** Writes `length` bytes of `buffer` from `offset` at file `position`; resolves with the bytes written. */
  readonly write: (
    buffer: Uint8Array,
    offset: number,
    length: number,
    position: number,
  ) => Promise<number>
  /** Flushes what was written to the storage device. */
  readonly sync: () => Promise<void>
  /** The file's size in bytes now. */
  readonly size: () => Promise<number>
  readonly exactIdentity: () => Promise<ProtectedFileExactIdentity>
  readonly close: () => Promise<void>
}

/**
 * Creates `path` with `mode` (the umask applies) and opens it to read and write. It fails when
 * anything is at `path`, a symbolic link included, so the file is the one this call made.
 */
export async function createExclusiveFile(path: string, mode: number) {
  const flags =
    constants.O_RDWR | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0)
  const handle = await fs.open(path, flags, mode)
  const created: ExclusiveFileHandle = {
    descriptor: handle.fd,
    read: async (buffer, offset, length, position) =>
      (await handle.read(buffer, offset, length, position)).bytesRead,
    write: async (buffer, offset, length, position) =>
      (await handle.write(buffer, offset, length, position)).bytesWritten,
    sync: () => handle.sync(),
    size: async () => (await handle.stat()).size,
    exactIdentity: async () => {
      const stats = await handle.stat({ bigint: true })
      return { device: stats.dev, inode: stats.ino, birthtimeNs: stats.birthtimeNs }
    },
    close: () => handle.close(),
  }
  return created
}
